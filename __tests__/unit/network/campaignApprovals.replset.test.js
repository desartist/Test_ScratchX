/**
 * CAMPAIGN_PAUSE / CAMPAIGN_RESUME (P1 step 5) on a replica set, so execution runs in a real
 * transaction: a Super Distributor requests, ScratchX approves, the campaign's status changes
 * by the retailer's own rules, and the retailer is told. Never another network's campaign.
 */
jest.mock('@/lib/subscriptionAccessGuard', () => ({ checkPlanAccess: jest.fn() }));

const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { checkPlanAccess } = require('@/lib/subscriptionAccessGuard');
const Account = require('@/models/accountModel').default;
const Campaign = require('@/models/campaignModel').default;
const LuckyDrawCampaign = require('@/models/luckyDrawCampaignModel').default;
const LuckyDraw = require('@/models/luckyDrawModel').default;
const Notification = require('@/models/notificationModel').default;
const PlatformAuditLog = require('@/models/platformAuditLogModel').default;
const ApprovalRequest = require('@/models/approvalRequestModel').default;
const Session = require('@/models/sessionModel').default;
const { createRequest, transition } = require('@/lib/services/approvals/approvalService');
const { setDistributorSuperDistributor } = require('@/lib/services/network/hierarchyService');

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [Account, Campaign, LuckyDrawCampaign, LuckyDraw, Notification, PlatformAuditLog, ApprovalRequest, Session]) {
    await M.createCollection().catch(() => {});
  }
  for (const M of [Account, ApprovalRequest]) await M.init();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

const DAY = 864e5;
const at = (d) => new Date(Date.now() + d * DAY);
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `p${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

let admin;
let sd;
let shop;
let outsider;
beforeEach(async () => {
  checkPlanAccess.mockReset();
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  const dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Kochi Mart' } });
  outsider = await make('Merchant', { parentId: (await make('Distributor'))._id });
});

const iw = async (merchant, extra = {}) =>
  (await Campaign.collection.insertOne({ merchantId: merchant._id, campaignName: 'Diwali Scratch', status: 'active', startDate: at(-5), endDate: at(20), ...extra })).insertedId;
const ld = async (merchant, extra = {}) =>
  (
    await LuckyDrawCampaign.collection.insertOne({
      merchantId: merchant._id,
      name: 'Mega Draw',
      status: 'active',
      drawType: 'digital',
      startDate: at(-3),
      endDate: at(10),
      minBillAmount: 500,
      prizeTiers: [{ rank: 1, prizeDescription: 'TV', quantity: 1 }],
      ...extra,
    })
  ).insertedId;

const ask = (type, campaignKind, campaignId) =>
  createRequest(sd, { type, payload: { campaignKind, campaignId: String(campaignId) }, reason: 'Retailer asked us', submit: true });
const approve = (r) => transition(admin, r._id, 'approve', { note: 'OK' });

it('pause then resume an Instant Win campaign; the retailer is told each time', async () => {
  const id = await iw(shop);
  const pause = await ask('CAMPAIGN_PAUSE', 'instant_win', id);
  expect(pause.subjectLabel).toBe('Diwali Scratch (Kochi Mart)');
  expect((await Campaign.findById(id).lean()).status).toBe('active'); // nothing changes until approved
  expect((await approve(pause)).status).toBe('executed');
  expect((await Campaign.findById(id).lean()).status).toBe('paused');
  expect(await Notification.countDocuments({ ownerId: shop._id, ownerType: 'merchant', title: /paused/ })).toBe(1);

  // Can't pause it twice; can resume.
  await expect(ask('CAMPAIGN_PAUSE', 'instant_win', id)).rejects.toMatchObject({ statusCode: 409 });
  const resume = await ask('CAMPAIGN_RESUME', 'instant_win', id);
  expect((await approve(resume)).status).toBe('executed');
  expect((await Campaign.findById(id).lean()).status).toBe('active');
});

it('refuses other networks’ campaigns, drafts and past end dates', async () => {
  await expect(ask('CAMPAIGN_PAUSE', 'instant_win', await iw(outsider))).rejects.toMatchObject({ statusCode: 404 });
  await expect(ask('CAMPAIGN_PAUSE', 'instant_win', await iw(shop, { status: 'draft' }))).rejects.toMatchObject({ statusCode: 409 });
  await expect(ask('CAMPAIGN_RESUME', 'instant_win', await iw(shop, { status: 'paused', endDate: at(-1) }))).rejects.toMatchObject({ statusCode: 409 });
  await expect(ask('CAMPAIGN_PAUSE', 'nonsense', await iw(shop))).rejects.toMatchObject({ statusCode: 400 });
  // Distributors can't raise these.
  const dist = await Account.findById(shop.parentId);
  await expect(
    createRequest(dist, { type: 'CAMPAIGN_PAUSE', payload: { campaignKind: 'instant_win', campaignId: String(await iw(shop)) }, reason: 'x', submit: true })
  ).rejects.toMatchObject({ statusCode: 403 });
});

it('a Lucky Draw: paused, then resumed only if the retailer’s plan still allows it', async () => {
  const id = await ld(shop);
  expect((await approve(await ask('CAMPAIGN_PAUSE', 'lucky_draw', id))).status).toBe('executed');
  expect((await LuckyDrawCampaign.findById(id).lean()).status).toBe('paused');

  // Plan no longer includes Lucky Draw: approval is recorded but the change isn't applied.
  checkPlanAccess.mockResolvedValue({ allowed: false, plan: null, subscription: null, reason: 'Upgrade to Smart' });
  const blocked = await approve(await ask('CAMPAIGN_RESUME', 'lucky_draw', id));
  expect(blocked.status).toBe('approved');
  expect(blocked.executionError).toBeTruthy();
  expect((await LuckyDrawCampaign.findById(id).lean()).status).toBe('paused');

  // With the plan back, retrying applies it.
  checkPlanAccess.mockResolvedValue({ allowed: true, plan: { limits: { maxLuckyDrawCampaigns: -1 } } });
  const retried = await transition(admin, blocked._id, 'retry');
  expect(retried.status).toBe('executed');
  expect((await LuckyDrawCampaign.findById(id).lean()).status).toBe('active');
});

it('a Lucky Draw suspended by ScratchX isn’t handled here', async () => {
  await expect(ask('CAMPAIGN_RESUME', 'lucky_draw', await ld(shop, { status: 'suspended' }))).rejects.toThrow(/suspended/);
});
