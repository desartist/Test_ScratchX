// Removes Lucky Draw data from a TEST database, so it can be tried again from activation: draws, entries,
// winners, activations, free entries and their history. Accounts, plans, stores, Instant Win campaigns and
// the add-on offer are never touched.
//
//   npm run lucky-draw:reset                                   # shows what each retailer has, deletes nothing
//   npm run lucky-draw:reset -- --email owner@shop.com         # shows it for one retailer
//   npm run lucky-draw:reset -- --email owner@shop.com --apply # backs it up, then deletes it
//   npm run lucky-draw:reset -- --all --apply                  # the same for every retailer
//   npm run lucky-draw:reset -- --restore <backup file>        # puts a backup back
//
// Works only on a database whose name ends in _dev, _test or _demo; it refuses the live one. The backup
// goes to ~/scratchx-backups (it holds customers' names and numbers: delete it when it is not needed).
// Reads MONGODB_URI (or DB_URL) from the environment / .env.local.
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';

const { EJSON } = mongoose.mongo.BSON;

const has = (name) => process.argv.includes(`--${name}`);
const value = (name) => (has(name) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : null);
const [email, restore, all, apply] = [value('email')?.trim().toLowerCase(), value('restore'), has('all'), has('apply')];

const stop = async (message) => {
  console.error(message);
  await mongoose.disconnect();
  process.exit(1);
};
if (has('email') && !email?.includes('@')) await stop('Give the retailer’s email: --email owner@shop.com');
if (has('restore') && !restore) await stop('Give the backup file: --restore <file>');
if (email && all) await stop('Use --email or --all, not both.');
if (apply && !email && !all) await stop('Say whose data to delete: --email owner@shop.com, or --all.');
const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) await stop('MONGODB_URI (or DB_URL) is not set');

await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const { db, name } = mongoose.connection;
console.log(`Database: ${name}\n`);
if (!/_(dev|test|demo)$/.test(name)) await stop('Refused: this works only on a test database (its name must end in _dev, _test or _demo). Nothing was changed.');

if (restore) {
  const saved = EJSON.parse(fs.readFileSync(restore, 'utf8'));
  if (saved.database !== name) await stop(`Refused: that backup is from "${saved.database}".`);
  for (const [collection, docs] of Object.entries(saved.data)) {
    for (const doc of docs) await db.collection(collection).replaceOne({ _id: doc._id }, doc, { upsert: true });
    if (docs.length) console.log(`  ${collection}: ${docs.length} put back`);
  }
  await mongoose.disconnect();
  process.exit(0);
}

// What belongs to a draw, and what belongs to the retailer. Draws themselves go last.
const BY_DRAW = ['luckydrawwinners', 'luckydrawentries', 'luckydrawotps', 'luckydrawqrcodes', 'luckydrawredrawrequests', 'luckydrawauditlogs', 'luckydraws'];
const BY_RETAILER = ['luckydrawledgers', 'luckydrawcreditlots', 'luckydrawactivations', 'luckydrawaddonalerts', 'luckydrawaddonevents'];
const draws = db.collection('luckydrawcampaigns');

const account = email ? await db.collection('accounts').findOne({ email, role: 'Merchant' }) : null;
if (email && !account) await stop(`No retailer has the email ${email}. Nothing was changed.`);
const mine = account ? { merchantId: account._id } : {};
const drawIds = account ? await draws.distinct('_id', mine) : null;
const filters = [
  ...BY_DRAW.map((c) => [c, account ? { campaignId: { $in: drawIds } } : {}]),
  ...BY_RETAILER.map((c) => [c, mine]),
  ['accountcodes', { purpose: 'lucky_draw_activation', ...(account ? { accountId: account._id } : {}) }],
  ['notifications', { type: 'lucky_draw', ...(account ? { ownerId: account._id } : {}) }],
  ['luckydrawcampaigns', mine],
];

const owners = account ? [account._id] : [...new Map([...(await draws.distinct('merchantId')), ...(await db.collection('luckydrawactivations').distinct('merchantId'))].map((id) => [String(id), id])).values()];
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '?');
for (const id of owners) {
  const who = await db.collection('accounts').findOne({ _id: id }, { projection: { name: 1, email: 1, businessInfo: 1 } });
  const list = await draws.find({ merchantId: id }).project({ name: 1, status: 1 }).toArray();
  const entries = await db.collection('luckydrawentries').countDocuments({ campaignId: { $in: list.map((d) => d._id) } });
  const plan = await db.collection('subscriptions').findOne({ ownerId: id, status: { $in: ['active', 'trial'] } }, { sort: { purchaseDate: -1 } });
  const activated = await db.collection('luckydrawactivations').findOne({ merchantId: id });
  console.log(`${who?.businessInfo?.businessName || who?.name || 'Retailer'} <${who?.email || id}>: ${list.length} draws, ${entries} entries, add-on ${activated ? 'activated' : 'not activated'}, plan ${plan ? `${plan.planType} since ${day(plan.unlimitedScratches?.grantedAt || plan.purchaseDate)}` : 'none'}`);
  for (const d of list) console.log(`    - ${d.name} (${d.status})`);
}

const found = [];
for (const [collection, filter] of filters) found.push([collection, filter, await db.collection(collection).countDocuments(filter)]);
const total = found.reduce((sum, [, , n]) => sum + n, 0);
console.log(`\n${apply ? 'Deleting' : 'Would delete'} ${total} records${account ? ` of ${email}` : ''}:`);
for (const [collection, , n] of found) if (n) console.log(`  ${collection}: ${n}`);

if (!total) console.log('  nothing');
else if (!apply) console.log('\nNothing was deleted. Add --email <email> --apply (one retailer) or --all --apply (everyone).');
else {
  const data = {};
  for (const [collection, filter] of found) data[collection] = await db.collection(collection).find(filter).toArray();
  const dir = path.join(os.homedir(), 'scratchx-backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `lucky-draw-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, EJSON.stringify({ database: name, data }, { relaxed: false }), { mode: 0o600 });
  console.log(`\nBackup saved: ${file}`);
  // Exactly the records in the backup, so nothing made in the meantime is lost without one.
  for (const [collection] of found) if (data[collection].length) await db.collection(collection).deleteMany({ _id: { $in: data[collection].map((d) => d._id) } });
  console.log('Deleted. To undo: npm run lucky-draw:reset -- --restore "' + file + '"');
}
await mongoose.disconnect();
