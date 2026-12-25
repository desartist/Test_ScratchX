/**
 * Demo Mode: no "customer is at the store" (250 m) check on demo.thescratchx.com — its stores are
 * sample Mumbai addresses and prospects play from wherever they are. Production keeps the check.
 * Runs the real participate route and the scan page's campaign route, with the flag off and on.
 */
const mongoose = require('mongoose');

jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn(async () => {}) }));

const STORE = { lat: 19.1364, lng: 72.8296 }; // Andheri West
const FAR = { lat: 28.6139, lng: 77.209 }; // New Delhi, ~1,150 km away

function load(demo) {
  const previous = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  const out = {};
  const connected = require('mongoose');
  jest.doMock('mongoose', () => connected);
  jest.isolateModules(() => {
    out.participate = require('@/app/api/customer/participate/route');
    out.campaignRoute = require('@/app/api/customer/campaign/[id]/route');
    out.Store = require('@/models/storeModel').default;
    out.Campaign = require('@/models/campaignModel').default;
    out.Range = require('@/models/rangeModel').default;
  });
  if (previous === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = previous;
  return out;
}

async function retailWorld({ Store, Campaign, Range }) {
  const merchantId = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('accounts').insertOne({
    _id: merchantId, role: 'Merchant', status: 'active', email: `m${merchantId}@example.com`,
    profile: { businessModel: 'Retail' },
  });
  const store = await Store.create(global.createMockStore(merchantId, { latitude: STORE.lat, longitude: STORE.lng }));
  const campaign = await Campaign.create({
    merchantId, campaignName: 'Made in the demo', status: 'active', displayCoupons: 6,
    startDate: new Date(Date.now() - 86400000), endDate: new Date(Date.now() + 86400000),
    allocated_scratch_cards: 100, used_scratch_cards: 0, remaining_scratch_cards: 100,
    assignedStores: [{
      storeId: store._id, storeName: store.store_name, storeCode: store.store_code,
      address: '1 Main St', city: 'Mumbai', state: 'MH', pincode: '400053',
      contactPerson: 'Asha', contactNumber: '9876543210', latitude: STORE.lat, longitude: STORE.lng,
      allocated_scratch_cards: 100, assignedBy: merchantId, status: 'active',
    }],
  });
  const range = await Range.create({
    campaignId: campaign._id, minAmount: 1, maxAmount: 499,
    rewards: [{ rewardId: 'r1', type: 'flat', value: 50, isActive: true, quantityEnabled: false }],
  });
  return { store, campaign, range };
}

const playFrom = (participate, { store, campaign, range }, where) => participate.POST({
  json: async () => ({
    campaignId: String(campaign._id), rangeId: String(range._id), billAmount: 0, customerConsent: true,
    customerLatitude: where.lat, customerLongitude: where.lng,
    verifiedStore: { storeId: String(store._id), storeName: store.store_name, latitude: STORE.lat, longitude: STORE.lng },
  }),
  headers: { get: () => null },
});

const scanPageCampaign = async (campaignRoute, campaign) => (await (await campaignRoute.GET(
  { headers: { get: () => null }, url: `http://x/api/customer/campaign/${campaign._id}` },
  { params: Promise.resolve({ id: String(campaign._id) }) },
)).json()).data.campaign;

// The store-distance check is switched off everywhere for now (lib/featureFlags.js
// CUSTOMER_LOCATION_VALIDATION_ENABLED = false), so a far customer plays in production too; the
// difference left between production and demo is the scan page's skipsGeofence flag.
test('production: with the store-distance check off, a far customer still plays', async () => {
  const mods = load(false);
  const world = await retailWorld(mods);
  const res = await playFrom(mods.participate, world, FAR);
  const body = await res.json();
  expect([res.status, body.success]).toEqual([201, true]);
  expect(await scanPageCampaign(mods.campaignRoute, world.campaign)).toMatchObject({ isWholesale: false, skipsGeofence: false });
});

test('demo: the same retail campaign plays from anywhere, and the scan page skips the location step', async () => {
  const mods = load(true);
  const world = await retailWorld(mods);
  const res = await playFrom(mods.participate, world, FAR);
  const body = await res.json();
  expect([res.status, body.success]).toEqual([201, true]);
  expect(await scanPageCampaign(mods.campaignRoute, world.campaign)).toMatchObject({ isWholesale: false, skipsGeofence: true });
});
