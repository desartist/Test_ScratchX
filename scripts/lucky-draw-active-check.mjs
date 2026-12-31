// Lists the retailers who have more than one active Lucky Draw. Only one can be active at a time
// since 2026-12-30; draws that were already running are left alone and run to their end. The rule
// applies the next time a draw is started or resumed.
//
//   npm run lucky-draw:active-check
//
// Read only: it never changes anything. Reads MONGODB_URI (or DB_URL) from the environment / .env.local.
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) {
  console.error('MONGODB_URI (or DB_URL) is not set');
  process.exit(1);
}
await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const db = mongoose.connection;

const rows = await db.collection('luckydrawcampaigns')
  .aggregate([
    { $match: { status: 'active', endDate: { $gt: new Date() } } },
    { $sort: { startDate: -1 } },
    { $group: { _id: '$merchantId', draws: { $push: { name: '$name', startDate: '$startDate', endDate: '$endDate' } } } },
    { $match: { 'draws.1': { $exists: true } } },
  ])
  .toArray();

const day = (date) => new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
if (!rows.length) console.log('No retailer has more than one active Lucky Draw.');
for (const row of rows) {
  const account = await db.collection('accounts').findOne({ _id: row._id }, { projection: { name: 1, businessInfo: 1 } });
  console.log(`\n${account?.businessInfo?.businessName || account?.name || 'Retailer'} (${row._id}): ${row.draws.length} active`);
  for (const d of row.draws) console.log(`  - ${d.name}: entries ${day(d.startDate)} to ${day(d.endDate)}`);
}
await mongoose.disconnect();
