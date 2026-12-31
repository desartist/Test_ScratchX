/**
 * Demo data for demo.thescratchx.com — wipes the demo database and seeds it again.
 *
 * Used by `npm run seed:demo` (scripts/seed-demo.mjs) and the nightly /api/demo/reset.
 * Everything is dated relative to `now`, so the demo always looks current, and the generators
 * are deterministic, so the same customers and numbers come back after every reset.
 *
 * Two sizes (`dataset`):
 *  - 'minimal' (the default): only what's needed to sign in and build campaigns live during a
 *    demo — the plans, the Retailer and Wholesaler with their stores and an active Smart plan.
 *    No campaigns, Lucky Draws, customers, plays or notifications.
 *  - 'full' (`npm run seed:demo:env -- --full`, or DEMO_SEED=full for the nightly reset): all
 *    of the sample data below.
 *
 * What 'full' creates (Merchant panel only — no Admin, Super Distributor, Distributor or Sales
 * Executive accounts):
 *  - the Core and Smart plans (if missing);
 *  - Retailer  retailer@demo.thescratchx.com   (profile.businessModel 'Retail', Smart plan, 3 stores)
 *  - Wholesaler wholesaler@demo.thescratchx.com (profile.businessModel 'Wholesale', Smart plan, 3 stores)
 *  - Instant Win campaigns in every state (draft, scheduled, live, ended) with ~60 days of scans,
 *    plays, wins and customers (lib/demo/instantWinDemo.js);
 *  - the public "Customer journey" campaign the /demo page shows as a QR code — on the Wholesaler,
 *    because only wholesale campaigns skip the 250 m store geofence (anyone can play it anywhere);
 *  - the six Lucky Draws for the Retailer (lib/demo/luckyDrawDemo.js);
 *  - a few notifications.
 * Customer names are invented, phone numbers start with 55 (no Indian mobile does) and emails
 * use example.com.
 *
 * Plain relative imports (no "@/") so the plain-Node script can load it too.
 */
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import Account from '../../models/accountModel.js';
import Store from '../../models/storeModel.js';
import Subscription from '../../models/subscriptionModel.js';
import SubscriptionPlan from '../../models/subscriptionPlanModel.js';
import Notification from '../../models/notificationModel.js';
import ScratchCardTransaction from '../../models/scratchCardTransactionModel.js';
import { upsertSubscriptionPlans } from '../seeds/subscriptionPlanDefinitions.js';
import { PLATFORM_NOTICE_VERSION } from '../platformNoticeContent.js';
import { DEMO_PERSONAS, DEMO_JOURNEY_CAMPAIGN_NAME } from '../demoMode.js';
import { LUCKY_DRAW_ADDON_ENABLED } from '../featureFlags.js';
import { createDemoLuckyDraws } from './luckyDrawDemo.js';
import { activateDemoAddon, createDemoAddonOffer } from './luckyDrawAddonDemo.js';
import { createInstantWinDemo } from './instantWinDemo.js';

const DAY = 24 * 60 * 60 * 1000;
const DEMO_EMAIL_DOMAIN = '@demo.thescratchx.com';

/** Collections the wipe leaves alone: plan definitions, platform settings, rate-limit counters. */
const KEEP_COLLECTIONS = new Set(['subscriptionplans', 'platformsettings', 'ratelimitbuckets']);

/**
 * Refuses anything but a demo database: the name must end in "_demo", and it must not hold any
 * real account (an account outside @demo.thescratchx.com, or any non-Merchant role). This is
 * what keeps a mistyped MONGODB_URI from ever wiping scratchx_pro or scratchx_dev.
 */
export async function assertDemoDatabase(connection = mongoose.connection) {
  const name = connection?.name || '';
  if (!name.endsWith('_demo')) {
    throw new Error(`Refusing to seed: database "${name || '(none)'}" is not a demo database (its name must end in "_demo").`);
  }
  const real = await connection.db.collection('accounts').countDocuments({
    $or: [{ email: { $not: new RegExp(`${DEMO_EMAIL_DOMAIN.replace(/\./g, '\\.')}$`, 'i') } }, { role: { $ne: 'Merchant' } }],
  });
  if (real > 0) {
    throw new Error(`Refusing to seed: database "${name}" holds ${real} account(s) that are not demo accounts.`);
  }
}

/** Empties every collection of the demo database except KEEP_COLLECTIONS. */
async function wipeDemoDatabase(connection) {
  const collections = await connection.db.listCollections({}, { nameOnly: true }).toArray();
  let emptied = 0;
  for (const { name } of collections) {
    if (KEEP_COLLECTIONS.has(name) || name.startsWith('system.')) continue;
    await connection.db.collection(name).deleteMany({});
    emptied += 1;
  }
  return emptied;
}

/** A long random password nobody knows: demo logins go through /api/demo/login, never a password. */
const unguessablePassword = () => bcrypt.hash(crypto.randomBytes(32).toString('base64url'), 10);

const PERSONAS = {
  retailer: {
    email: DEMO_PERSONAS.retailer.email,
    firstName: 'Sharma',
    lastName: 'General Store',
    phone: '5500000001',
    profile: {
      storeName: 'Sharma General Store',
      storeAddress: 'Shop 4, Lokhandwala Market, Andheri West, Mumbai',
      businessType: 'Grocery & Daily Needs',
      businessModel: 'Retail',
      countryCode: 'IN',
      storeLocation: 'Mumbai',
    },
    stores: [
      {
        key: 'andheri', store_name: 'Andheri West', store_code: 'SXDEMOAW', is_main_store: true, isDefaultStore: true, storeType: 'MAIN',
        address: 'Shop 4, Lokhandwala Market, Andheri West', city: 'Mumbai', state: 'Maharashtra', pincode: '400053',
        latitude: 19.1364, longitude: 72.8296, contact_person: 'Rakesh Mehta', contact_number: '5500000011',
      },
      {
        key: 'bandra', store_name: 'Bandra', store_code: 'SXDEMOBD',
        address: '22 Linking Road, Bandra West', city: 'Mumbai', state: 'Maharashtra', pincode: '400050',
        latitude: 19.0607, longitude: 72.8362, contact_person: 'Sonal Kapoor', contact_number: '5500000012',
      },
      {
        key: 'thane', store_name: 'Thane', store_code: 'SXDEMOTH',
        address: 'Shop 11, Ghodbunder Road, Thane West', city: 'Thane', state: 'Maharashtra', pincode: '400607',
        latitude: 19.2296, longitude: 72.9736, contact_person: 'Vinod Patil', contact_number: '5500000013',
      },
    ],
  },
  wholesaler: {
    email: DEMO_PERSONAS.wholesaler.email,
    firstName: 'Patel',
    lastName: 'Wholesale Traders',
    phone: '5500000002',
    profile: {
      storeName: 'Patel Wholesale Traders',
      storeAddress: 'Gala 12, Mahavir Compound, Bhiwandi',
      businessType: 'FMCG Wholesale',
      businessModel: 'Wholesale',
      countryCode: 'IN',
      storeLocation: 'Bhiwandi',
    },
    stores: [
      {
        key: 'bhiwandi', store_name: 'Bhiwandi Warehouse', store_code: 'SXDEMOBW', is_main_store: true, isDefaultStore: true, storeType: 'MAIN',
        address: 'Gala 12, Mahavir Compound, Kalher, Bhiwandi', city: 'Bhiwandi', state: 'Maharashtra', pincode: '421302',
        latitude: 19.2183, longitude: 73.0398, contact_person: 'Hitesh Patel', contact_number: '5500000021',
      },
      {
        key: 'masjid', store_name: 'Masjid Bunder Depot', store_code: 'SXDEMOMB',
        address: '41 Narsi Natha Street, Masjid Bunder', city: 'Mumbai', state: 'Maharashtra', pincode: '400009',
        latitude: 18.9533, longitude: 72.8362, contact_person: 'Imran Shaikh', contact_number: '5500000022',
      },
      {
        key: 'vashi', store_name: 'Vashi APMC Outlet', store_code: 'SXDEMOVA',
        address: 'Shop 7, APMC Market Phase II, Sector 19, Vashi', city: 'Navi Mumbai', state: 'Maharashtra', pincode: '400703',
        latitude: 19.0771, longitude: 73.0072, contact_person: 'Kiran Jadhav', contact_number: '5500000023',
      },
    ],
  },
};

async function createMerchant(persona, now) {
  const account = await Account.create({
    email: persona.email,
    firstName: persona.firstName,
    lastName: persona.lastName,
    name: `${persona.firstName} ${persona.lastName}`,
    phone: persona.phone,
    password: await unguessablePassword(),
    role: 'Merchant',
    status: 'active',
    isEmailVerified: true,
    emailVerifiedAt: new Date(now.getTime() - 120 * DAY),
    source: 'Internal',
    profile: persona.profile,
    platformNotice: { accepted: true, acceptedAt: new Date(now.getTime() - 120 * DAY), version: PLATFORM_NOTICE_VERSION },
  });
  // "Member since" four months ago.
  const since = new Date(now.getTime() - 120 * DAY);
  await Account.collection.updateOne({ _id: account._id }, { $set: { createdAt: since } });
  account.createdAt = since;
  return account;
}

/** The stores, as /api/stores creates them: first one main/default, a 0-quantity "Store created" transaction each. */
async function createStores(merchant, persona, now) {
  const stores = {};
  for (const [i, { key, ...data }] of persona.stores.entries()) {
    const main = i === 0;
    const store = await Store.create({
      merchant_id: merchant._id, status: 'active', is_main_store: main, isDefaultStore: main, storeType: main ? 'MAIN' : 'BRANCH', ...data,
    });
    const createdAt = new Date(now.getTime() - (118 - i * 10) * DAY);
    await Store.collection.updateOne({ _id: store._id }, { $set: { createdAt, updatedAt: createdAt } });
    const txn = await ScratchCardTransaction.create({
      merchant_id: merchant._id, store_id: store._id, action_type: 'inventory_added', quantity: 0, previous_balance: 0, new_balance: 0,
      status: 'completed', created_by: merchant._id, source_system: 'web_dashboard', remarks: `Store created: ${data.store_name}`,
    });
    await ScratchCardTransaction.collection.updateOne({ _id: txn._id }, { $set: { createdAt, updatedAt: createdAt } });
    stores[key] = { ...store.toObject(), createdAt };
  }
  return stores;
}

async function createSubscription(merchant, plan, stores, now) {
  const purchaseDate = new Date(now.getTime() - 40 * DAY);
  const subscription = await Subscription.create({
    ownerId: merchant._id,
    ownerType: 'merchant',
    merchantId: merchant._id,
    planId: plan._id,
    planType: 'SMART',
    status: 'active',
    billingCycle: 'one-time',
    purchaseDate,
    unlimitedScratches: {
      isActive: true,
      grantedAt: purchaseDate,
      validUntil: new Date(purchaseDate.getTime() + 365 * DAY),
      scratchValidityType: 'yearly',
      daysRemaining: Math.round((purchaseDate.getTime() + 365 * DAY - now.getTime()) / DAY),
    },
  });
  // What plan purchase and the first store set on the account (the campaign list's empty state
  // reads activePlan; the store onboarding reads mainStoreId/onboarding).
  const mainStore = Object.values(stores)[0];
  await Account.collection.updateOne({ _id: merchant._id }, {
    $set: {
      activePlan: 'SMART',
      subscriptionId: subscription._id,
      planPurchaseDate: purchaseDate,
      mainStoreId: mainStore._id,
      'onboarding.hasCompletedStoreCreation': true,
      'onboarding.firstStoreCreatedAt': mainStore.createdAt,
    },
  });
  return subscription;
}

async function createNotifications(merchant, items, now) {
  const docs = items.map(({ hoursAgo, read = false, ...n }) => ({
    ownerId: merchant._id,
    ownerType: 'merchant',
    severity: 'low',
    read,
    ...n,
    createdAt: new Date(now.getTime() - hoursAgo * 60 * 60 * 1000),
  }));
  for (const doc of docs) {
    const saved = await Notification.create(doc);
    await Notification.collection.updateOne({ _id: saved._id }, { $set: { createdAt: doc.createdAt, updatedAt: doc.createdAt } });
  }
  return docs.length;
}

/**
 * Removes all demo data and seeds nothing (`npm run seed:demo -- --clear`). Same guards as the
 * seed; plans, platform settings and rate-limit counters stay. The demo landing page then says the
 * demos aren't set up until the next seed (or the nightly reset) runs.
 */
export async function clearDemo({ connection = mongoose.connection } = {}) {
  await assertDemoDatabase(connection);
  return { database: connection.name, emptiedCollections: await wipeDemoDatabase(connection) };
}

export const DEMO_DATASETS = ['minimal', 'full'];

/** The dataset to seed: an explicit choice, else DEMO_SEED, else 'minimal'. */
export function resolveDemoDataset(choice = process.env.DEMO_SEED) {
  const value = String(choice || 'minimal').trim().toLowerCase();
  if (!DEMO_DATASETS.includes(value)) throw new Error(`Unknown demo dataset "${choice}" (use minimal or full)`);
  return value;
}

/**
 * Wipes and reseeds the demo database. Returns a short summary (counts and the ids the
 * landing page and docs refer to).
 */
export async function seedDemo({ now = new Date(), log = () => {}, connection = mongoose.connection, dataset } = {}) {
  const size = resolveDemoDataset(dataset);
  await assertDemoDatabase(connection);
  const emptied = await wipeDemoDatabase(connection);
  log(`Emptied ${emptied} collection(s)`);

  await upsertSubscriptionPlans(SubscriptionPlan, log);
  const smart = await SubscriptionPlan.findOne({ name: 'Smart' }).lean();
  if (!smart?.features?.canUseLuckyDraw) throw new Error('The Smart plan must allow Lucky Draw');

  // The Lucky Draw add-on, once it is switched on: the Retailer has it, the Wholesaler can activate it.
  const addonOffer = LUCKY_DRAW_ADDON_ENABLED === true ? await createDemoAddonOffer(now) : null;

  const summary = { database: connection.name, seededAt: now.toISOString(), dataset: size, personas: {} };

  for (const key of ['retailer', 'wholesaler']) {
    const persona = PERSONAS[key];
    const merchant = await createMerchant(persona, now);
    const stores = await createStores(merchant, persona, now);
    await createSubscription(merchant, smart, stores, now);

    if (size === 'minimal') {
      if (addonOffer && key === 'retailer') await activateDemoAddon({ merchant, offer: addonOffer, now });
      summary.personas[key] = { accountId: String(merchant._id), stores: Object.keys(stores).length };
      log(`${persona.profile.storeName}: ${Object.keys(stores).length} stores, Smart plan (no sample campaigns)`);
      continue;
    }
    const instantWin = await createInstantWinDemo({
      merchant,
      stores,
      kind: key,
      now,
      journeyCampaignName: key === 'wholesaler' ? DEMO_JOURNEY_CAMPAIGN_NAME : null,
    });
    summary.personas[key] = { accountId: String(merchant._id), stores: Object.keys(stores).length, ...instantWin.summary };
    log(`${persona.profile.storeName}: ${Object.keys(stores).length} stores, ${instantWin.summary.campaigns} campaigns, ${instantWin.summary.plays} plays`);

    if (key === 'retailer') {
      const draws = await createDemoLuckyDraws({ merchant: merchant.toObject(), stores, now });
      summary.personas.retailer.luckyDraws = Object.keys(draws).length;
      log(`Lucky Draws: ${Object.keys(draws).length}`);
      if (addonOffer) await activateDemoAddon({ merchant, offer: addonOffer, campaignId: draws.diwali.id, now });
    }
    if (instantWin.journeyCampaignId) summary.journeyCampaignId = String(instantWin.journeyCampaignId);

    const firstStore = Object.values(stores)[0];
    await createNotifications(merchant, [
      {
        type: 'system_alert', title: '🏪 Your first store is live!', message: `${firstStore.store_name} is ready. Assign a campaign to start rewarding customers.`,
        actionUrl: '/stores', actionText: 'View Stores', read: true, hoursAgo: (now.getTime() - firstStore.createdAt.getTime()) / (60 * 60 * 1000),
      },
      ...(instantWin.notifications || []),
    ], now);
  }

  return summary;
}
