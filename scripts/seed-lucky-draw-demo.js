/**
 * Lucky Draw client demo data (local only).
 *
 *   node scripts/seed-lucky-draw-demo.js                      # Andheri West at its real location
 *   node scripts/seed-lucky-draw-demo.js --lat=19.13 --lng=72.83   # Andheri West at your location
 *   node scripts/seed-lucky-draw-demo.js --clear              # remove every draw: the list shows its empty state
 *
 * Safe to rerun: it deletes the six demo draws (by name, for the demo merchant) and recreates
 * them with dates relative to "now", so "entries closed 1 hour ago" is true again after a rerun.
 *
 * What it sets up for test-merchant@scratchx.local:
 *  - subscription on the Smart plan (features.canUseLuckyDraw = true)
 *  - three active stores with locations: Andheri West, Bandra, Thane
 *  - six Lucky Draws, one per draw type and stage (type keys; the screens show live_online as
 *    "Digital draw" and digital as "Live online draw"):
 *      Diwali     digital,     entries open
 *      Navratri   live_online, entries closed 1h ago, ready to reveal, 5 prize levels (QR + staff entries)
 *      Ganesh     physical,    entries closed 1h ago, ready to pick winners, 4 prize levels (staff entries)
 *      Monsoon    digital,     completed, claim codes printed
 *      Weekend    physical,    entries open (staff add entries at the counter)
 *      New Year   live_online, draft
 *  With --clear it keeps the account, plan and stores but removes every draw of the merchant.
 *
 * Refuses to run against a non-local MongoDB. The draws themselves are built by
 * lib/demo/luckyDrawDemo.js (shared with the demo.thescratchx.com seed).
 */
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Account from '../models/accountModel.js';
import Store from '../models/storeModel.js';
import Subscription from '../models/subscriptionModel.js';
import SubscriptionPlan from '../models/subscriptionPlanModel.js';
import { DEMO_NAMES, createDemoLuckyDraws, removeMerchantLuckyDraws } from '../lib/demo/luckyDrawDemo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env.local'), quiet: true });
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const MERCHANT_EMAIL = 'test-merchant@scratchx.local';
const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:3000';
const DAY = 24 * 60 * 60 * 1000;

// ── args ──────────────────────────────────────────────────────────────────────
function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const andheriLat = Number(arg('lat') ?? process.env.DEMO_LAT ?? 19.1364);
const andheriLng = Number(arg('lng') ?? process.env.DEMO_LNG ?? 72.8296);
if (!Number.isFinite(andheriLat) || !Number.isFinite(andheriLng) || Math.abs(andheriLat) > 90 || Math.abs(andheriLng) > 180) {
  console.error('Invalid --lat / --lng');
  process.exit(1);
}


// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  const uri = process.env.MONGODB_URI || process.env.DB_URL;
  if (!uri) throw new Error('MONGODB_URI is not set in .env.local or .env');
  const host = uri.replace(/^mongodb(\+srv)?:\/\/([^@]*@)?/, '').split(/[/?]/)[0];
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
    throw new Error(`Refusing to seed demo data into a non-local database (${host}).`);
  }
  if (process.env.OTP_PROVIDER && process.env.OTP_PROVIDER !== 'console') {
    console.warn(`⚠  OTP_PROVIDER=${process.env.OTP_PROVIDER}: SMS will be really sent. Set it to "console" for the demo.`);
  }

  await mongoose.connect(uri);
  const now = new Date();
  console.log(`Seeding Lucky Draw demo into ${host}/${mongoose.connection.name} at ${now.toISOString()}`);

  // Plans and test accounts (the repo's own seeds read .env, so pass the URI through).
  const childEnv = { ...process.env, MONGODB_URI: uri };
  if (!(await SubscriptionPlan.exists({ name: 'Smart' }))) {
    console.log('Smart plan missing: running seed:plans');
    execFileSync('node', ['scripts/seed-subscription-plans.js'], { cwd: ROOT, env: childEnv, stdio: 'inherit' });
  }
  if (!(await Account.exists({ email: MERCHANT_EMAIL }))) {
    console.log('Test merchant missing: running seed:accounts');
    execFileSync('node', ['scripts/seed-test-accounts.js'], { cwd: ROOT, env: childEnv, stdio: 'inherit' });
  }
  const smart = await SubscriptionPlan.findOne({ name: 'Smart' }).lean();
  if (!smart?.features?.canUseLuckyDraw) throw new Error('The Smart plan does not have features.canUseLuckyDraw = true');
  const merchant = await Account.findOne({ email: MERCHANT_EMAIL }).lean();
  if (!merchant) throw new Error(`${MERCHANT_EMAIL} not found`);

  // Subscription → Smart.
  const sub = await Subscription.findOne({ ownerId: merchant._id, ownerType: 'merchant' });
  if (sub) {
    sub.planId = smart._id;
    sub.planType = 'SMART';
    sub.status = 'active';
    await sub.save();
  } else {
    await Subscription.create({
      ownerId: merchant._id,
      ownerType: 'merchant',
      merchantId: merchant._id,
      planId: smart._id,
      planType: 'SMART',
      status: 'active',
      billingCycle: 'one-time',
      purchaseDate: now,
      unlimitedScratches: {
        isActive: true,
        grantedAt: now,
        validUntil: new Date(now.getTime() + 90 * DAY),
        scratchValidityType: 'quarterly',
        daysRemaining: 90,
      },
    });
  }
  console.log('✓ Subscription on the Smart plan');

  // Stores.
  const STORES = [
    {
      key: 'andheri', store_name: 'Andheri West', store_code: 'SXDEMOAW',
      address: 'Shop 4, Lokhandwala Market, Andheri West', city: 'Mumbai', state: 'Maharashtra', pincode: '400053',
      latitude: andheriLat, longitude: andheriLng, contact_person: 'Rakesh Mehta', contact_number: '9820011223',
    },
    {
      key: 'bandra', store_name: 'Bandra', store_code: 'SXDEMOBD',
      address: '22 Linking Road, Bandra West', city: 'Mumbai', state: 'Maharashtra', pincode: '400050',
      latitude: 19.0607, longitude: 72.8362, contact_person: 'Sonal Kapoor', contact_number: '9820044556',
    },
    {
      key: 'thane', store_name: 'Thane', store_code: 'SXDEMOTH',
      address: 'Shop 11, Ghodbunder Road, Thane West', city: 'Thane', state: 'Maharashtra', pincode: '400607',
      latitude: 19.2296, longitude: 72.9736, contact_person: 'Vinod Patil', contact_number: '9820077889',
    },
  ];
  const stores = {};
  for (const { key, ...data } of STORES) {
    let store = await Store.findOne({ merchant_id: merchant._id, store_name: data.store_name });
    const codeOwner = await Store.findOne({ store_code: data.store_code }).select('merchant_id').lean();
    if (codeOwner && String(codeOwner.merchant_id) !== String(merchant._id)) {
      throw new Error(`Store code ${data.store_code} belongs to another merchant`);
    }
    if (!store) store = codeOwner ? await Store.findById(codeOwner._id) : new Store({ merchant_id: merchant._id });
    store.set({ ...data, status: 'active', isDeleted: false, deletedAt: null });
    await store.save();
    stores[key] = store.toObject();
  }
  console.log(`✓ Stores: Andheri West (${andheriLat}, ${andheriLng}), Bandra, Thane`);

  // Every Lucky Draw of the demo merchant goes (demo ones and any made by hand before the client flow),
  // so no old-style draw is left to break the screens.
  const removed = await removeMerchantLuckyDraws(merchant._id);
  if (removed) console.log(`✓ Removed ${removed} older demo draw(s)`);
  if (process.argv.includes('--clear')) {
    console.log(`\nNo lucky draws left for ${MERCHANT_EMAIL}: ${BASE_URL}/lucky-draws shows the empty state.`);
    console.log('Rerun without --clear to bring the demo draws back.');
    return;
  }

  const created = await createDemoLuckyDraws({ merchant, stores, now });

  // ── summary ────────────────────────────────────────────────────────────────
  const rows = [
    ['diwali', 'Live online draw · entries open', null],
    ['navratri', 'Digital draw · ready to reveal live, 5 prize levels', 'live'],
    ['ganesh', 'Physical draw · ready to pick winners, 4 prize levels', 'pick'],
    ['monsoon', 'Live online draw · completed', null],
    ['weekend', 'Physical draw · paused (resume it to see the one-active-draw box)', null],
    ['newYear', 'Digital draw · draft', null],
  ];
  console.log('\nDemo draws:');
  for (const [key, stage, action] of rows) {
    const id = String(created[key].id);
    console.log(`\n  ${DEMO_NAMES[key]}  [${stage}]  id ${id}`);
    console.log(`    owner page   ${BASE_URL}/lucky-draws/${id}`);
    if (action) console.log(`    ${action.padEnd(12)} ${BASE_URL}/lucky-draws/${id}/${action}`);
    console.log(`    public page  ${BASE_URL}/lucky-draw/${id}`);
    console.log(`    results page ${BASE_URL}/lucky-draw/${id}/reveal`);
  }
  const notClaimed = created.monsoon.winners.filter((w) => w.status === 'notified');
  console.log('\nMonsoon claim codes not yet redeemed (use on /lucky-draws/redeem):');
  for (const w of notClaimed) console.log(`    ${w.claimCode}  ${w.prizeDescription}  ${w.customerName}`);
  console.log(`\nLog in as ${MERCHANT_EMAIL} (log out and back in if you were already signed in).`);
}

main()
  .then(() => mongoose.disconnect())
  .catch(async (error) => {
    console.error('✗', error.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
