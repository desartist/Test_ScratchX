// Sets the Lucky Draw cap (limits.maxLuckyDrawCampaigns) on subscription plans that do not have it
// yet. Lucky Draws used to count against the scratch campaign cap; they now have their own.
//
//   npm run lucky-draw:plan-limits            # dry run: shows what would change
//   npm run lucky-draw:plan-limits -- --apply # writes it
//
// Defaults: 3 active Lucky Draws on plans with features.canUseLuckyDraw, 0 on the rest. Plans that
// already have a value are never touched. Reads MONGODB_URI (or DB_URL) from the environment / .env.local.
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) {
  console.error('MONGODB_URI (or DB_URL) is not set');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const ON = 3;
const OFF = 0;

await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const plans = mongoose.connection.collection('subscriptionplans');

for (const plan of await plans.find({}).project({ name: 1, 'features.canUseLuckyDraw': 1, 'limits.maxLuckyDrawCampaigns': 1 }).toArray()) {
  const current = plan.limits?.maxLuckyDrawCampaigns;
  if (current !== undefined && current !== null) {
    console.log(`= ${plan.name}: already ${current}`);
    continue;
  }
  const value = plan.features?.canUseLuckyDraw ? ON : OFF;
  console.log(`${apply ? '✓' : '~'} ${plan.name}: set maxLuckyDrawCampaigns = ${value}`);
  if (apply) await plans.updateOne({ _id: plan._id }, { $set: { 'limits.maxLuckyDrawCampaigns': value } });
}
if (!apply) console.log('\nDry run. Add -- --apply to write these values.');
await mongoose.disconnect();
