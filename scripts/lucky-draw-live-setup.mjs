// Prepares a database for Lucky Draw: the one script to run on live for that release.
//
//   npm run lucky-draw:live-setup              # shows what is missing, changes nothing
//   npm run lucky-draw:live-setup -- --apply   # does it
//
// 1. Plans: lets the Smart plan use Lucky Draw (3 active at most), Core not. Only where nothing is set yet;
//    prices and everything else in the plans stay as they are.
// 2. Indexes: only for the collections below. They hold the rules that two people at the same moment can't
//    break (one entry per customer and per QR, one active draw, one activation).
//
// It leaves out the scratch card rewards on purpose: their model deletes every reward 30 days after it was
// made, and `npm run db:sync-indexes` would switch that on. This only says whether it is on already.
// Nothing is deleted, and running it again is safe. Reads MONGODB_URI (or DB_URL) from the environment.
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';

const ALSO = ['accountCodeModel.js', 'rateLimitBucketModel.js', 'customerParticipationModel.js'];
const PLANS = { smart: { canUseLuckyDraw: true, maxLuckyDrawCampaigns: 3 }, core: { canUseLuckyDraw: false, maxLuckyDrawCampaigns: 0 } };

const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) {
  console.error('MONGODB_URI (or DB_URL) is not set');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const mark = apply ? '✓' : '~';
let failed = 0;

await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const db = mongoose.connection;
console.log(`Database: ${db.name}\n\nPlans`);

const plans = await db.collection('subscriptionplans').find({}).project({ name: 1, features: 1, limits: 1 }).toArray();
if (!plans.length) console.log('  none saved: the app then goes by Core / Smart on the subscription, so nothing is needed');
for (const plan of plans) {
  const wanted = PLANS[String(plan.name).trim().toLowerCase()];
  const has = { canUseLuckyDraw: plan.features?.canUseLuckyDraw, maxLuckyDrawCampaigns: plan.limits?.maxLuckyDrawCampaigns };
  if (!wanted) {
    console.log(`  ! ${plan.name}: not Core or Smart, left alone (Lucky Draw ${has.canUseLuckyDraw ? 'on' : 'off'})`);
    continue;
  }
  const set = {};
  if (has.canUseLuckyDraw == null) set['features.canUseLuckyDraw'] = wanted.canUseLuckyDraw;
  if (has.maxLuckyDrawCampaigns == null) set['limits.maxLuckyDrawCampaigns'] = wanted.maxLuckyDrawCampaigns;
  if (!Object.keys(set).length) {
    const differs = has.canUseLuckyDraw !== wanted.canUseLuckyDraw || (wanted.canUseLuckyDraw && has.maxLuckyDrawCampaigns === 0);
    console.log(`  ${differs ? '!' : '='} ${plan.name}: already set (Lucky Draw ${has.canUseLuckyDraw ? 'on' : 'off'}, limit ${has.maxLuckyDrawCampaigns})${differs ? ', not what this release expects' : ''}`);
    continue;
  }
  if (apply) await db.collection('subscriptionplans').updateOne({ _id: plan._id }, { $set: set });
  console.log(`  ${mark} ${plan.name}: ${Object.entries(set).map(([key, value]) => `${key} = ${value}`).join(', ')}`);
}

console.log('\nIndexes');
const files = [...fs.readdirSync('models').filter((file) => file.startsWith('luckyDraw') && file.endsWith('.js')), ...ALSO];
for (const file of files) {
  const { default: Model } = await import(pathToFileURL(path.resolve('models', file)).href);
  const indexNames = async () => (await Model.collection.indexes().catch((err) => (err.code === 26 ? [] : Promise.reject(err)))).map((index) => index.name);
  const before = await indexNames();
  const missing = Model.schema.indexes()
    .map(([keys, options]) => options.name || Object.entries(keys).map(([key, way]) => `${key}_${way}`).join('_'))
    .filter((name) => !before.includes(name));
  if (!missing.length) {
    console.log(`  = ${Model.collection.name}: complete`);
    continue;
  }
  if (apply) {
    try {
      await Model.createCollection();
      await Model.createIndexes();
    } catch (err) {
      failed += 1;
      console.error(`  ✗ ${Model.collection.name}: ${err.message}`);
      continue;
    }
  }
  console.log(`  ${mark} ${Model.collection.name}: ${missing.length} ${apply ? 'added' : 'to add'} (${missing.join(', ')})`);
}

const rewards = db.collection('scratchcardrecords');
const rule = (await rewards.indexes().catch(() => [])).find((index) => index.expireAfterSeconds != null);
const old = await rewards.countDocuments({ createdAt: { $lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } });
console.log('\nScratch card rewards (only looked at)');
console.log(rule
  ? `  The 30-day delete rule is ALREADY ON here: rewards are deleted ${Math.round(rule.expireAfterSeconds / 86400)} days after they are made.`
  : `  The 30-day delete rule is off here. Keep it so: don't run db:sync-indexes on this database. ${old} rewards are older than 30 days and would be deleted.`);

if (failed) console.error(`\n${failed} not done, see ✗ above. The rest is in place; running this again is safe.`);
else console.log(apply ? '\nDone.' : '\nNothing changed. Add -- --apply to do it.');
await mongoose.disconnect();
process.exitCode = failed ? 1 : 0;
