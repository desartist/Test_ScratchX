/**
 * Reward issuance through the real customer routes:
 *   POST /api/customer/participate              (bill range → cards; reward is picked here)
 *   POST /api/customer/participate/[id]/reveal  (customer scratches and sees the reward)
 *   POST /api/customer/participate/[id]/claim   (name + mobile: the reward is theirs)
 *
 * Proves: only eligible rewards are issued; issuing and scratching never touch stock;
 * CLAIMING takes exactly one unit (no cashier yet — the claim is the redemption, see
 * lib/featureFlags.js); and when nothing is eligible the request is refused BEFORE any
 * participation, scratch card or campaign inventory is consumed.
 */
const mongoose = require('mongoose');

jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn(async () => {}) }));
// Only the staff redemption route authenticates; the customer routes are public.
const mockStaff = { account: null };
jest.mock('@/lib/auth', () => ({
  requireAuth: jest.fn(async () => ({ account: mockStaff.account, error: null })),
}));

const participate = require('@/app/api/customer/participate/route');
const reveal = require('@/app/api/customer/participate/[participationId]/reveal/route');
const claim = require('@/app/api/customer/participate/[participationId]/claim/route');
const storeRedemptions = require('@/app/api/store-redemptions/route');
const RedemptionService = require('@/lib/redemptionService').default;
const { CASHIER_REDEMPTION_ENABLED } = require('@/lib/featureFlags');
const Range = require('@/models/rangeModel').default;
const Campaign = require('@/models/campaignModel').default;
const Store = require('@/models/storeModel').default;
const ScratchCardRecord = require('@/models/scratchCardRecordModel').default;
const CustomerParticipation = require('@/models/customerParticipationModel').default;

const LAT = 19.076;
const LNG = 72.8479;

async function makeWorld(rewards) {
  const merchantId = new mongoose.Types.ObjectId();
  // consumeInventory checks the merchant's Account exists.
  await mongoose.connection.collection('accounts').insertOne({
    _id: merchantId, role: 'Merchant', status: 'active', email: `m${merchantId}@example.com`,
  });
  const store = await Store.create(global.createMockStore(merchantId, { latitude: LAT, longitude: LNG }));
  const campaign = await Campaign.create({
    merchantId,
    campaignName: 'Festival',
    startDate: new Date(Date.now() - 86400000),
    endDate: new Date(Date.now() + 86400000),
    status: 'active',
    displayCoupons: 6,
    allocated_scratch_cards: 100,
    used_scratch_cards: 0,
    remaining_scratch_cards: 100,
    assignedStores: [{
      storeId: store._id, storeName: store.store_name, storeCode: store.store_code,
      address: '1 Main St', city: 'Mumbai', state: 'MH', pincode: '400001',
      contactPerson: 'Asha', contactNumber: '9876543210', latitude: LAT, longitude: LNG,
      allocated_scratch_cards: 100, assignedBy: merchantId, status: 'active',
    }],
  });
  const range = await Range.create({ campaignId: campaign._id, minAmount: 1, maxAmount: 499, rewards });
  return { campaign, store, range };
}

let mobileSeq = 9000000000;
// The customer's browser: the participate route sets the sx_device cookie; reveal and claim
// only accept that same device.
const requestWith = (body, cookie = null) => ({
  json: async () => body,
  headers: { get: (name) => (name.toLowerCase() === 'cookie' ? cookie : null) },
});

async function submit({ campaign, store, range }) {
  const res = await participate.POST({
    json: async () => ({
      campaignId: String(campaign._id),
      rangeId: String(range._id),
      billAmount: 0,
      customerLatitude: LAT,
      customerLongitude: LNG,
      customerConsent: true,
      verifiedStore: { storeId: String(store._id), storeName: store.store_name, latitude: LAT, longitude: LNG },
    }),
    headers: { get: () => null },
  });
  const device = (res.headers.get('set-cookie') || '').match(/sx_device=([^;]+)/)?.[1];
  const body = await res.json();
  if (body?.data) body.data.cookie = device ? `sx_device=${device}` : null;
  return { status: res.status, body };
}

const rewardsNow = async (rangeId) => (await Range.collection.findOne({ _id: rangeId })).rewards;

const R = (rewardId, extra = {}) => ({
  rewardId, type: 'flat', value: 50, isActive: true,
  quantityEnabled: false, totalQuantity: null, remainingQuantity: null, redeemedQuantity: 0, ...extra,
});

test('Case 7 — every reward inactive: refused, and nothing is consumed', async () => {
  const w = await makeWorld([R('a', { isActive: false }), R('b', { isActive: false })]);
  const { status, body } = await submit(w);

  expect(status).toBe(409);
  expect(body.error).toBe('No rewards are currently available for this billing range.');
  expect(await CustomerParticipation.countDocuments()).toBe(0);
  expect(await ScratchCardRecord.countDocuments()).toBe(0);
  const c = await Campaign.collection.findOne({ _id: w.campaign._id });
  expect(c.used_scratch_cards).toBe(0); // scratch allocation untouched
});

test('exhausted limited rewards count as unavailable too', async () => {
  const w = await makeWorld([R('a', { quantityEnabled: true, totalQuantity: 2, remainingQuantity: 0, redeemedQuantity: 2, isActive: false })]);
  expect((await submit(w)).status).toBe(409);
});

test('Case 6 / 12 — only the eligible reward is ever issued; issuing never moves stock', async () => {
  const w = await makeWorld([
    R('off1', { isActive: false }),
    R('empty', { quantityEnabled: true, totalQuantity: 3, remainingQuantity: 0, redeemedQuantity: 3, isActive: false }),
    R('live', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 5, remainingQuantity: 5 }),
    R('off2', { isActive: false }),
  ]);
  for (let i = 0; i < 6; i++) {
    const { status } = await submit(w);
    expect(status).toBe(201);
  }
  const cards = await ScratchCardRecord.find().lean();
  expect(cards).toHaveLength(6);
  expect(cards.every((card) => card.reward_id === 'live')).toBe(true);
  // Six customers received it; none redeemed → stock unchanged.
  const live = (await rewardsNow(w.range._id)).find((r) => r.rewardId === 'live');
  expect(live).toMatchObject({ remainingQuantity: 5, redeemedQuantity: 0 });
});

test('Case 22 — a reward switched off after the range was read is not issued from stale data', async () => {
  const w = await makeWorld([R('stale'), R('fresh')]);
  // Deactivate 'stale' between the route's read and its issue: the re-check
  // against the live document must reject it and re-pick.
  const realFindById = Range.findById.bind(Range);
  const spy = jest.spyOn(Range, 'findById').mockImplementationOnce(async (...args) => {
    const doc = await realFindById(...args);
    doc.rewards = doc.rewards.map((r) => (r.rewardId === 'fresh' ? { ...r, isActive: false } : r)); // route sees only 'stale' as eligible
    await Range.collection.updateOne({ _id: w.range._id }, { $set: { 'rewards.0.isActive': false } }); // ...which is switched off now
    return doc;
  });
  const { status } = await submit(w);
  spy.mockRestore();
  // 'stale' is off in the DB and 'fresh' looked off to the route, but the
  // fresh re-read finds 'fresh' active → issued; 'stale' never is.
  expect(status).toBe(201);
  const card = await ScratchCardRecord.findOne().lean();
  expect(card.reward_id).toBe('fresh');
});

async function revealOf(participationId, scratchCardId, cookie) {
  const res = await reveal.POST(requestWith({ scratchCardId }, cookie), { params: Promise.resolve({ participationId }) });
  return { status: res.status, body: await res.json() };
}

async function claimOf(participationId, cookie, mobile = String(mobileSeq++)) {
  const res = await claim.POST(requestWith({ customerName: 'Riya', customerMobile: mobile }, cookie), { params: Promise.resolve({ participationId }) });
  return { status: res.status, body: await res.json() };
}

/** Scratch, then claim with name + mobile — the whole customer path after the cards. */
async function scratchAndClaim(data, mobile) {
  expect((await revealOf(data.participationId, data.scratchCardId, data.cookie)).status).toBe(200);
  return claimOf(data.participationId, data.cookie, mobile);
}

test('the cashier flow is switched off for now', () => {
  expect(CASHIER_REDEMPTION_ENABLED).toBe(false);
});

test('Feature 3 — scratching takes nothing; claiming takes exactly one unit, even on a retry', async () => {
  const w = await makeWorld([R('g', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 4, remainingQuantity: 4 })]);
  const { body } = await submit(w);
  const { participationId, scratchCardId, cookie } = body.data;

  // Scratched: the reward is seen, nothing is taken yet.
  expect((await revealOf(participationId, scratchCardId, cookie)).status).toBe(200);
  const seen = await CustomerParticipation.findById(participationId).setOptions({ includeUnclaimed: true }).lean();
  expect(seen.status).toBe('scratched');
  expect(seen.customer_mobile ?? null).toBeNull();
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ remainingQuantity: 4, redeemedQuantity: 0 });
  expect((await revealOf(participationId, scratchCardId, cookie)).status).toBe(200); // a retry changes nothing

  // Claimed with name + mobile: one unit taken, a Reward ID, the 5-minute counter window.
  const claimed = await claimOf(participationId, cookie, '9811111111');
  expect(claimed.status).toBe(200);
  expect(claimed.body.data.rewardCode).toMatch(/^SX-\d{6}$/);
  const p = await CustomerParticipation.findById(participationId).lean();
  expect(p).toMatchObject({ status: 'revealed', customer_name: 'Riya', customer_mobile: '9811111111', reward_code: claimed.body.data.rewardCode });
  expect(p.reward_claim_expires_at - p.claimed_at).toBe(5 * 60 * 1000);
  expect(await ScratchCardRecord.findById(scratchCardId).lean()).toMatchObject({ status: 'revealed', stock_stage: 'reveal' });
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ remainingQuantity: 3, redeemedQuantity: 1, isActive: true });

  // Double tap / retry with the same mobile: same Reward ID, no second unit.
  const again = await claimOf(participationId, cookie, '9811111111');
  expect(again.status).toBe(200);
  expect(again.body.data.rewardCode).toBe(claimed.body.data.rewardCode);
  expect((await claimOf(participationId, cookie, '9822222222')).status).toBe(409);
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ remainingQuantity: 3, redeemedQuantity: 1 });
});

test('a claim that fails half-way gives the unit back, and the retry takes exactly one', async () => {
  const w = await makeWorld([R('g', { quantityEnabled: true, totalQuantity: 4, remainingQuantity: 4 })]);
  const { body } = await submit(w);
  const { participationId, scratchCardId, cookie } = body.data;
  expect((await revealOf(participationId, scratchCardId, cookie)).status).toBe(200);
  // Stock is taken, then the next step fails: everything rolls back.
  const spy = jest.spyOn(ScratchCardRecord, 'findOneAndUpdate').mockImplementationOnce(() => { throw new Error('network blip'); });
  expect((await claimOf(participationId, cookie, '9833333333')).status).toBe(500);
  spy.mockRestore();
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ remainingQuantity: 4, redeemedQuantity: 0 });
  expect((await CustomerParticipation.findById(participationId).setOptions({ includeUnclaimed: true }).lean()).status).toBe('scratched');

  expect((await claimOf(participationId, cookie, '9833333333')).status).toBe(200);
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ remainingQuantity: 3, redeemedQuantity: 1 });
});

test('unlimited rewards are never touched by a claim', async () => {
  const w = await makeWorld([R('u')]);
  const { body } = await submit(w);
  expect((await scratchAndClaim(body.data)).status).toBe(200);
  expect((await rewardsNow(w.range._id))[0]).toMatchObject({ quantityEnabled: false, remainingQuantity: null, redeemedQuantity: 0 });
});

test('Case 14 — a legacy range (rewards without ids or flags) keeps working', async () => {
  const w = await makeWorld([{ type: 'flat', value: 30 }, { type: 'percentage', value: 5 }]);
  const { status } = await submit(w);
  expect(status).toBe(201);
  const card = await ScratchCardRecord.findOne().lean();
  expect(card.reward_id).toBeNull(); // unlimited, as before
});

/**
 * END-TO-END through the real routes — the path a real customer takes: bill range → cards →
 * scratch → claim with name + mobile. With no cashier, the claim is the redemption: stock goes
 * down when the customer claims, and the counter endpoint is switched off.
 */
describe('END-TO-END: participate → scratch → claim (= redeemed)', () => {
  const stockOf = async (rangeId) => {
    const r = (await rewardsNow(rangeId))[0];
    return { remaining: r.remainingQuantity, redeemed: r.redeemedQuantity, active: r.isActive };
  };

  async function customerWinsAndReveals(w) {
    const { status, body } = await submit(w);
    expect(status).toBe(201);
    expect((await scratchAndClaim(body.data)).status).toBe(200);
    return { participationId: body.data.participationId, scratchCardId: body.data.scratchCardId };
  }

  test('a gift with quantity 2: each claim takes one; at 0 it switches off', async () => {
    const w = await makeWorld([
      R('gift2', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 2, remainingQuantity: 2 }),
    ]);

    // Received and even scratched — stock untouched until the claim.
    const pending = await submit(w);
    expect(pending.status).toBe(201);
    expect((await revealOf(pending.body.data.participationId, pending.body.data.scratchCardId, pending.body.data.cookie)).status).toBe(200);
    expect(await stockOf(w.range._id)).toEqual({ remaining: 2, redeemed: 0, active: true });

    // Customer A claims → 1 left.
    expect((await claimOf(pending.body.data.participationId, pending.body.data.cookie)).status).toBe(200);
    expect(await stockOf(w.range._id)).toEqual({ remaining: 1, redeemed: 1, active: true });

    // Customer B claims → 0 left, coupon switches off.
    await customerWinsAndReveals(w);
    expect(await stockOf(w.range._id)).toEqual({ remaining: 0, redeemed: 2, active: false });

    // Nothing left to win in this range now.
    expect((await submit(w)).status).toBe(409);
  });

  test('the last unit: two customers scratch it, only the first to claim gets it', async () => {
    const w = await makeWorld([
      R('last', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 1, remainingQuantity: 1 }),
    ]);
    const a = await submit(w);
    const b = await submit(w); // both issued — stock is never reserved
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);

    expect((await revealOf(b.body.data.participationId, b.body.data.scratchCardId, b.body.data.cookie)).status).toBe(200);
    expect((await scratchAndClaim(a.body.data)).status).toBe(200);
    const late = await claimOf(b.body.data.participationId, b.body.data.cookie);
    expect(late.status).toBe(410);
    expect(late.body.data.code).toBe('OUT_OF_STOCK');
    expect(late.body.error).toMatch(/no longer available/);

    // B's attempt is retired (a rescan starts fresh: the device lock is lifted) and stock never goes negative.
    const bp = await CustomerParticipation.findById(b.body.data.participationId).setOptions({ includeUnclaimed: true }).lean();
    expect(bp.status).toBe('expired');
    expect(bp.revealed_at).toBeNull();
    expect((await ScratchCardRecord.findById(b.body.data.scratchCardId).lean()).status).toBe('expired');
    expect(await stockOf(w.range._id)).toEqual({ remaining: 0, redeemed: 1, active: false });
  });

  test('the cashier endpoint is switched off and changes nothing', async () => {
    const w = await makeWorld([
      R('g', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 5, remainingQuantity: 5 }),
    ]);
    const a = await customerWinsAndReveals(w);
    mockStaff.account = {
      _id: new mongoose.Types.ObjectId(), role: 'Store_Staff', storeId: w.store._id, parentId: w.campaign.merchantId,
    };
    const res = await storeRedemptions.POST({ json: async () => ({ scratchCardId: a.scratchCardId }) });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('CASHIER_REDEMPTION_DISABLED');
    expect((await ScratchCardRecord.findById(a.scratchCardId).lean()).status).toBe('revealed');
    expect(await stockOf(w.range._id)).toEqual({ remaining: 4, redeemed: 1, active: true });
  });

  test('turning the cashier back on later: a card that took stock at claim never takes or returns a second unit', async () => {
    const w = await makeWorld([
      R('g', { type: 'gift', value: 'img', quantityEnabled: true, totalQuantity: 5, remainingQuantity: 5 }),
    ]);
    const a = await customerWinsAndReveals(w);
    expect(await stockOf(w.range._id)).toEqual({ remaining: 4, redeemed: 1, active: true });

    // The service the counter would call (the route itself is switched off).
    const result = await RedemptionService.redeemScratchCard(
      w.campaign.merchantId, null, w.store._id, a.scratchCardId, new mongoose.Types.ObjectId(), 'later',
    );
    expect((await ScratchCardRecord.findById(a.scratchCardId).lean()).status).toBe('redeemed');
    expect(await stockOf(w.range._id)).toEqual({ remaining: 4, redeemed: 1, active: true });

    await RedemptionService.reverseRedemption(result.transaction._id, new mongoose.Types.ObjectId(), 'undo');
    expect((await ScratchCardRecord.findById(a.scratchCardId).lean()).status).toBe('revealed');
    expect(await stockOf(w.range._id)).toEqual({ remaining: 4, redeemed: 1, active: true });
  });
});

/**
 * The customer flow order (bill range → pick a card → scratch → claim with name + mobile → show
 * at the counter): what the new order changes and what protects it.
 */
describe('claim after scratch', () => {
  const campaignCounts = async (id) => {
    const c = await Campaign.findById(id).lean();
    return { used: c.used_scratch_cards, redeemed: c.redeemed_scratch_cards };
  };

  test('playing needs no name or mobile; the play stays out of merchant counts until claimed', async () => {
    const w = await makeWorld([R('u')]);
    const { status, body } = await submit(w);
    expect(status).toBe(201);
    expect(body.data.cookie).toMatch(/^sx_device=[0-9a-f-]{36}$/);
    const raw = await CustomerParticipation.findById(body.data.participationId).setOptions({ includeUnclaimed: true }).lean();
    expect(raw).toMatchObject({ status: 'verified', customer_consent: false });
    expect(raw.customer_mobile ?? null).toBeNull();
    expect(raw.device_id).toBe(body.data.cookie.split('=')[1]);

    // Merchant/admin screens query the model normally: unclaimed plays are invisible…
    expect(await CustomerParticipation.countDocuments({ campaign_id: w.campaign._id })).toBe(0);
    expect(await CustomerParticipation.aggregate([{ $match: { campaign_id: w.campaign._id } }])).toHaveLength(0);
    // …while the campaign counts the scratch card used.
    expect(await campaignCounts(w.campaign._id)).toEqual({ used: 1, redeemed: 0 });

    expect((await scratchAndClaim(body.data, '9844444444')).status).toBe(200);
    expect(await CustomerParticipation.countDocuments({ campaign_id: w.campaign._id })).toBe(1);
    expect(await campaignCounts(w.campaign._id)).toEqual({ used: 1, redeemed: 1 });
  });

  test('one scratch per device per campaign every 15 minutes; before scratching, the same cards come back', async () => {
    const w = await makeWorld([R('u')]);
    const first = await submit(w);
    const { cookie, participationId } = first.body.data;
    const again = (extra = {}) => participate.POST(requestWith({
      campaignId: String(w.campaign._id), rangeId: String(w.range._id), billAmount: 0,
      customerLatitude: LAT, customerLongitude: LNG,
      verifiedStore: { storeId: String(w.store._id), storeName: w.store.store_name, latitude: LAT, longitude: LNG },
      ...extra,
    }, cookie));

    // Not scratched yet: same device, same range → the same play (nothing consumed).
    const resumed = await again();
    expect(resumed.status).toBe(200);
    expect((await resumed.json()).data).toMatchObject({ resumed: true, participationId });
    expect(await campaignCounts(w.campaign._id)).toEqual({ used: 1, redeemed: 0 });

    // Scratched (claimed or not): the device is locked for 15 minutes.
    expect((await revealOf(participationId, first.body.data.scratchCardId, cookie)).status).toBe(200);
    const locked = await again();
    expect(locked.status).toBe(429);
    expect((await locked.json()).data).toMatchObject({ cooldown: true, remainingMinutes: 15 });

    // Another phone is not affected.
    expect((await submit(w)).status).toBe(201);
  });

  test('only the device that played can scratch and claim', async () => {
    const w = await makeWorld([R('u')]);
    const { body } = await submit(w);
    const other = 'sx_device=00000000-0000-4000-8000-000000000000';
    expect((await revealOf(body.data.participationId, body.data.scratchCardId, other)).status).toBe(403);
    expect((await revealOf(body.data.participationId, body.data.scratchCardId, null)).status).toBe(403);
    expect((await revealOf(body.data.participationId, body.data.scratchCardId, body.data.cookie)).status).toBe(200);
    expect((await claimOf(body.data.participationId, other)).status).toBe(403);
    expect((await claimOf(body.data.participationId, body.data.cookie)).status).toBe(200);
  });

  test('one claim per mobile per campaign every 15 minutes', async () => {
    const w = await makeWorld([R('u')]);
    const a = await submit(w);
    expect((await scratchAndClaim(a.body.data, '9855555555')).status).toBe(200);

    const b = await submit(w); // another device…
    expect((await revealOf(b.body.data.participationId, b.body.data.scratchCardId, b.body.data.cookie)).status).toBe(200);
    const blocked = await claimOf(b.body.data.participationId, b.body.data.cookie, '9855555555'); // …same mobile
    expect(blocked.status).toBe(429);
    expect(blocked.body.data).toMatchObject({ cooldown: true });
    expect((await claimOf(b.body.data.participationId, b.body.data.cookie, '9866666666')).status).toBe(200);
  });

  test('claiming needs a scratch first, valid details, and happens within 10 minutes of the scratch', async () => {
    const w = await makeWorld([R('u')]);
    const { body } = await submit(w);
    const { participationId, scratchCardId, cookie } = body.data;
    expect((await claimOf(participationId, cookie)).status).toBe(400); // not scratched yet
    expect((await revealOf(participationId, scratchCardId, cookie)).status).toBe(200);

    const bad = async (customerName, customerMobile) => (await claim.POST(
      requestWith({ customerName, customerMobile }, cookie), { params: Promise.resolve({ participationId }) },
    )).json();
    expect((await bad('', '9877777777')).data).toMatchObject({ field: 'customerName' });
    expect((await bad('Riya', '98777')).data).toMatchObject({ field: 'customerMobile' });

    // 12 minutes after the scratch: past the 10-minute window and its 1-minute grace (exactly 11
    // minutes would sit on the limit and pass whenever the claim runs in the same millisecond).
    await CustomerParticipation.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(participationId) },
      { $set: { revealed_at: new Date(Date.now() - 12 * 60 * 1000) } },
    );
    const late = await claimOf(participationId, cookie);
    expect(late.status).toBe(410);
    expect(late.body.data).toMatchObject({ expired: true });
  });
});
