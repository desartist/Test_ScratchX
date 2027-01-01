// Compares every retailer's Lucky Draw entries (what is left of each lot) with the ledger and with the
// entries customers really made.
//
//   npm run lucky-draw:credits-check
//
// Read only: it never changes anything. Reads MONGODB_URI (or DB_URL) from the environment / .env.local.
// Ends with exit code 1 when something doesn't add up. Run it while few customers are entering: an entry
// saved during the check can show as a difference once.
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) {
  console.error('MONGODB_URI (or DB_URL) is not set');
  process.exit(1);
}
await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const db = mongoose.connection;

const byLot = (rows) => new Map(rows.map((r) => [String(r._id), r]));
const [lots, ledger, entries] = await Promise.all([
  db.collection('luckydrawcreditlots').find({}).toArray(),
  db.collection('luckydrawledgers').aggregate([
    { $group: { _id: '$lotId', sum: { $sum: '$delta' }, granted: { $sum: { $cond: [{ $eq: ['$type', 'granted'] }, '$delta', 0] } }, used: { $sum: { $cond: [{ $eq: ['$type', 'used'] }, 1, 0] } } } },
  ]).toArray().then(byLot),
  db.collection('luckydrawentries').aggregate([{ $match: { creditLotId: { $type: 'objectId' } } }, { $group: { _id: '$creditLotId', count: { $sum: 1 } } }]).toArray().then(byLot),
]);

let wrong = 0;
for (const lot of lots) {
  const line = ledger.get(String(lot._id)) || { sum: 0, granted: 0, used: 0 };
  const made = entries.get(String(lot._id))?.count || 0;
  const problems = [
    lot.remaining < 0 && `it is below zero (${lot.remaining})`,
    line.granted !== lot.quantity && `it has ${lot.quantity} entries, the ledger gave ${line.granted}`,
    line.sum !== lot.remaining && `${lot.remaining} are left, the ledger says ${line.sum}`,
    line.used !== made && `the ledger used ${line.used}, customers made ${made}`,
  ].filter(Boolean);
  if (!problems.length) continue;
  wrong += 1;
  const account = await db.collection('accounts').findOne({ _id: lot.merchantId }, { projection: { name: 1, businessInfo: 1 } });
  console.log(`\n${account?.businessInfo?.businessName || account?.name || 'Retailer'} (${lot.merchantId}), ${lot.kind} entries (${lot._id}):`);
  for (const p of problems) console.log(`  - ${p}`);
}
console.log(wrong ? `\n${wrong} of ${lots.length} don't add up.` : `All ${lots.length} add up.`);
await mongoose.disconnect();
process.exit(wrong ? 1 : 0);
