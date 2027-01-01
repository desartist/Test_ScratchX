// Sets up the Lucky Draw add-on offer: when it opens and closes, the free entries and the terms version.
// Each run with --apply saves a new version; the newest is the current one. Prices are left empty
// (nothing can be bought) until they are approved.
//
//   npm run lucky-draw:addon-offer -- --opens 2027-01-01 --terms 2027-01            # shows it, saves nothing
//   npm run lucky-draw:addon-offer -- --opens 2027-01-01 --terms 2027-01 --apply    # saves it
//
// Optional: --days 90 (how long it can be activated), --free 100, --free-days 30. Dates start at 00:00
// India time. Reads MONGODB_URI (or DB_URL) from the environment / .env.local.
import mongoose from 'mongoose';
import LuckyDrawOffer from '../models/luckyDrawOfferModel.js';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const opens = arg('opens');
const terms = arg('terms');
const days = Number(arg('days', '90'));
const freeEntries = Number(arg('free', '100'));
const freeDays = Number(arg('free-days', '30'));
if (!/^\d{4}-\d{2}-\d{2}$/.test(opens || '')) fail('Give the first day: --opens 2027-01-01');
if (!terms) fail('Give the version of the approved terms: --terms 2027-01');
if (![days, freeEntries, freeDays].every((n) => Number.isInteger(n) && n > 0)) fail('--days, --free and --free-days must be whole numbers above 0');
const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) fail('MONGODB_URI (or DB_URL) is not set');

const opensAt = new Date(`${opens}T00:00:00+05:30`);
if (Number.isNaN(opensAt.getTime())) fail('That is not a real date');
const closesAt = new Date(opensAt.getTime() + days * 24 * 60 * 60 * 1000);
const show = (date) => date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
const last = await LuckyDrawOffer.findOne().sort({ version: -1 }).lean();
const offer = new LuckyDrawOffer({ version: (last?.version || 0) + 1, opensAt, closesAt, freeEntries, freeDays, termsVersion: terms, pricing: last?.pricing || undefined });
await offer.validate();
console.log(`Database: ${mongoose.connection.name}`);
console.log(last ? `Now:  version ${last.version}, ${show(last.opensAt)} to ${show(new Date(last.closesAt.getTime() - 1))}, ${last.freeEntries} free entries for ${last.freeDays} days, terms ${last.termsVersion}` : 'Now:  no offer');
console.log(`New:  version ${offer.version}, ${show(opensAt)} to ${show(new Date(closesAt.getTime() - 1))}, ${freeEntries} free entries for ${freeDays} days, terms ${terms}`);
if (process.argv.includes('--apply')) {
  await offer.save();
  console.log('Saved.');
} else {
  console.log('\nNothing saved. Add --apply to save it.');
}
await mongoose.disconnect();
