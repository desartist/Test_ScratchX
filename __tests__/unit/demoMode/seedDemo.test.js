/**
 * lib/demo/seedDemo.js — the demo.thescratchx.com data. Runs the real seed against a test
 * database named *_demo and checks the data is what the real app would have written: counters
 * consistent with the plays, reward stock with the reveals, the replay cooldown, the geofence,
 * a playable public campaign, and the guards that keep it off any real database.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Store from '@/models/storeModel';
import Subscription from '@/models/subscriptionModel';
import SubscriptionPlan from '@/models/subscriptionPlanModel';
import Campaign from '@/models/campaignModel';
import Range from '@/models/rangeModel';
import CustomerParticipation from '@/models/customerParticipationModel';
import ScratchCardRecord from '@/models/scratchCardRecordModel';
import ScratchCardTransaction from '@/models/scratchCardTransactionModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import Notification from '@/models/notificationModel';
import { seedDemo, assertDemoDatabase, clearDemo, resolveDemoDataset } from '@/lib/demo/seedDemo';
import { DEMO_JOURNEY_CAMPAIGN_NAME, DEMO_PERSONAS } from '@/lib/demoMode';
import { campaignDisplayStatus } from '@/lib/campaignDisplayStatus';
import { PLATFORM_NOTICE_VERSION } from '@/lib/platformNoticeContent';

const NOW = new Date('2026-12-17T08:00:00Z'); // 13:30 IST
const MINUTE = 60 * 1000;

beforeAll(async () => {
  // Same in-memory server, but a database whose name ends in "_demo".
  const { host, port } = mongoose.connection;
  await mongoose.disconnect();
  await mongoose.connect(`mongodb://${host}:${port}/`, { dbName: 'jest_seed_demo' });
});

const merchantOf = async (persona) => Account.findOne({ email: DEMO_PERSONAS[persona].email }).select('+password').lean();

describe('guards', () => {
  it('refuses a database whose name does not end in _demo', async () => {
    for (const name of ['scratchx_pro', 'scratchx_dev', 'demo_scratchx', '']) {
      await expect(assertDemoDatabase({ name, db: mongoose.connection.db })).rejects.toThrow('is not a demo database');
    }
  });

  it('refuses a _demo database that holds real accounts', async () => {
    await Account.create({ email: 'owner@realshop.in', role: 'Merchant', status: 'active' });
    await expect(seedDemo({ now: NOW })).rejects.toThrow('not demo accounts');
    await Account.deleteMany({});
    await Account.create({ email: 'admin@demo.thescratchx.com', role: 'Super_Admin', status: 'active' });
    await expect(seedDemo({ now: NOW })).rejects.toThrow('not demo accounts');
    expect(await Account.countDocuments()).toBe(1); // nothing was wiped
  });
});

describe('the minimal demo (the default)', () => {
  beforeEach(async () => {
    await seedDemo({ now: NOW });
  }, 60000);

  it('has only what a live demo needs: the two Merchants, their stores and an active Smart plan', async () => {
    expect(await Account.countDocuments()).toBe(2);
    for (const persona of ['retailer', 'wholesaler']) {
      const account = await merchantOf(persona);
      expect(account).toMatchObject({
        role: 'Merchant', status: 'active', activePlan: 'SMART',
        onboarding: expect.objectContaining({ hasCompletedStoreCreation: true }),
      });
      expect(await Store.countDocuments({ merchant_id: account._id, status: 'active' })).toBe(3);
      expect(await Subscription.countDocuments({ ownerId: account._id, status: 'active' })).toBe(1);
    }
    expect(await SubscriptionPlan.findOne({ name: 'Smart' }).lean()).toMatchObject({ features: expect.objectContaining({ canUseLuckyDraw: true }) });
    // No sample data: everything else is created live.
    expect(await Campaign.countDocuments()).toBe(0);
    expect(await LuckyDrawCampaign.countDocuments()).toBe(0);
    expect(await CustomerParticipation.collection.countDocuments()).toBe(0);
    expect(await ScratchCardRecord.countDocuments()).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
  });

  it('a later full seed adds the sample data (and minimal wipes it again)', async () => {
    await seedDemo({ now: NOW, dataset: 'full' });
    expect(await Campaign.countDocuments()).toBeGreaterThan(0);
    await seedDemo({ now: NOW });
    expect(await Campaign.countDocuments()).toBe(0);
    expect(await Account.countDocuments()).toBe(2);
  }, 60000);

  it('picks the dataset from the option, then DEMO_SEED, else minimal', () => {
    expect(resolveDemoDataset(undefined)).toBe(process.env.DEMO_SEED ? resolveDemoDataset(process.env.DEMO_SEED) : 'minimal');
    expect(resolveDemoDataset('FULL')).toBe('full');
    expect(resolveDemoDataset('')).toBe('minimal');
    expect(() => resolveDemoDataset('huge')).toThrow('Unknown demo dataset');
  });
});

describe('the full sample demo', () => {
  let summary;
  beforeEach(async () => {
    summary = await seedDemo({ now: NOW, dataset: 'full' });
  }, 60000);

  it('creates the two Merchant personas, ready to use', async () => {
    expect(await Account.countDocuments()).toBe(2);
    for (const [persona, model] of [['retailer', 'Retail'], ['wholesaler', 'Wholesale']]) {
      const account = await merchantOf(persona);
      expect(account).toMatchObject({
        role: 'Merchant', status: 'active', activePlan: 'SMART',
        profile: expect.objectContaining({ businessModel: model }),
        platformNotice: expect.objectContaining({ accepted: true, version: PLATFORM_NOTICE_VERSION }),
        onboarding: expect.objectContaining({ hasCompletedStoreCreation: true }),
      });
      expect(account.password).toMatch(/^\$2[aby]\$/); // a random bcrypt hash: no known password
      const sub = await Subscription.findOne({ ownerId: account._id, ownerType: 'merchant' }).lean();
      expect(sub).toMatchObject({ status: 'active', planType: 'SMART', unlimitedScratches: expect.objectContaining({ isActive: true }) });
      expect(sub.unlimitedScratches.validUntil > NOW).toBe(true);
      expect(String(account.subscriptionId)).toBe(String(sub._id));
      const stores = await Store.find({ merchant_id: account._id }).lean();
      expect(stores).toHaveLength(3);
      expect(stores.filter((s) => s.is_main_store)).toHaveLength(1);
      expect(String(account.mainStoreId)).toBe(String(stores.find((s) => s.is_main_store)._id));
    }
    expect(await SubscriptionPlan.countDocuments()).toBe(2);
    expect(await LuckyDrawCampaign.countDocuments({ merchantId: (await merchantOf('retailer'))._id })).toBe(6);
    expect(await Notification.countDocuments()).toBeGreaterThan(4);
  });

  it('has campaigns in every state for both personas', async () => {
    for (const persona of ['retailer', 'wholesaler']) {
      const campaigns = await Campaign.find({ merchantId: (await merchantOf(persona))._id }).lean();
      const states = campaigns.map((c) => campaignDisplayStatus(c, NOW));
      for (const state of ['draft', 'scheduled', 'active', 'ended']) expect([persona, states]).toEqual([persona, expect.arrayContaining([state])]);
      for (const c of campaigns) {
        if (c.status === 'draft') {
          expect(c.assignedStores).toHaveLength(0);
          expect(c.qrCodeUrl).toBeNull();
        } else {
          expect(c.assignedStores.length).toBeGreaterThan(0);
          expect(c.qrCodeUrl).toMatch(/^data:image\/png;base64,/);
        }
        expect(await Range.countDocuments({ campaignId: c._id })).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every counter consistent with the plays, the way the real app does', async () => {
    const campaigns = await Campaign.find().lean();
    let plays = 0;
    for (const c of campaigns) {
      const parts = await CustomerParticipation.find({ campaign_id: c._id }).setOptions({ includeUnclaimed: true }).lean();
      const revealed = parts.filter((p) => p.status === 'revealed'); // claimed
      // Merchant screens only see claimed plays (the model hides plays with no mobile yet).
      expect(await CustomerParticipation.countDocuments({ campaign_id: c._id })).toBe(revealed.length);
      const txns = await ScratchCardTransaction.find({ campaign_id: c._id }).sort({ createdAt: 1 }).lean();
      plays += parts.length;
      expect(c.used_scratch_cards).toBe(parts.length);
      expect(c.tracking.qrCodesScanned).toBe(parts.length);
      expect(c.redeemed_scratch_cards).toBe(revealed.length);
      expect(c.remaining_scratch_cards).toBe(c.allocated_scratch_cards - c.used_scratch_cards - c.redeemed_scratch_cards);
      expect(c.remaining_scratch_cards).toBeGreaterThanOrEqual(0);
      expect(c.tracking.uniqueCustomers).toBe(0); // the real flow never moves it
      expect(txns.filter((t) => t.action_type === 'allocated_to_campaign')).toHaveLength(parts.length);
      expect(txns.filter((t) => t.action_type === 'redeemed')).toHaveLength(revealed.length);
      expect(txns.filter((t) => t.action_type === 'allocated_to_store')).toHaveLength(c.assignedStores.length);
      expect(await ScratchCardRecord.countDocuments({ campaign_id: c._id, stock_stage: 'reveal' })).toBe(revealed.length);
      expect(await ScratchCardRecord.countDocuments({ campaign_id: c._id, status: 'revealed' }))
        .toBe(parts.filter((p) => p.status === 'revealed' || p.status === 'scratched').length);
      for (const s of c.assignedStores) expect(s).toMatchObject({ allocated_scratch_cards: 1000, used_scratch_cards: 0, remaining_scratch_cards: 1000 });

      // Balance chain: scans walk "remaining" down, reveals walk "redeemed" up, in time order.
      let used = 0;
      let redeemed = 0;
      for (const t of txns) {
        if (t.action_type === 'allocated_to_campaign') {
          expect(t.previous_balance).toBe(c.allocated_scratch_cards - used - redeemed);
          expect(t.new_balance).toBe(t.previous_balance - 1);
          used += 1;
        } else if (t.action_type === 'redeemed') {
          expect([t.previous_balance, t.new_balance]).toEqual([redeemed, redeemed + 1]);
          redeemed += 1;
        }
      }

      // Reward stock: taken once per revealed card, and a reward that ran out is switched off.
      for (const range of await Range.find({ campaignId: c._id }).lean()) {
        for (const r of range.rewards) {
          const taken = await ScratchCardRecord.countDocuments({ reward_id: r.rewardId, stock_stage: 'reveal' }); // claimed
          if (r.quantityEnabled) {
            expect(r.redeemedQuantity).toBe(taken);
            expect(r.remainingQuantity).toBe(r.totalQuantity - taken);
            expect(r.isActive).toBe(r.remainingQuantity > 0);
          } else {
            expect(r.redeemedQuantity).toBe(0);
          }
        }
      }
    }
    expect(plays).toBe(summary.personas.retailer.plays + summary.personas.wholesaler.plays);
    expect(summary.personas.retailer.plays).toBeGreaterThan(400);
  });

  it('plays look like real customers in real stores', async () => {
    const parts = await CustomerParticipation.find().setOptions({ includeUnclaimed: true }).populate('campaign_id').lean();
    const codes = new Set();
    const retailerId = String((await merchantOf('retailer'))._id);
    const lastPlay = new Map();
    expect(parts.some((p) => p.status === 'verified')).toBe(true); // got cards, never scratched
    expect(parts.some((p) => p.status === 'scratched')).toBe(true); // scratched, never claimed
    for (const p of parts.sort((a, b) => a.createdAt - b.createdAt)) {
      expect(p.device_id).toMatch(/^[0-9a-f-]{16,64}$/);
      if (p.status === 'revealed') {
        // Claimed after the scratch: name + mobile, a unique Reward ID, the 5-minute counter window.
        expect(p.customer_mobile).toMatch(/^55\d{8}$/); // never a real Indian mobile
        expect(p.customer_name).toBeTruthy();
        expect(p.reward_code).toMatch(/^SX-\d{6}$/);
        expect(codes.has(`${p.campaign_id._id}:${p.reward_code}`)).toBe(false);
        codes.add(`${p.campaign_id._id}:${p.reward_code}`);
        expect(p.claimed_at > p.revealed_at).toBe(true);
        expect(p.reward_claim_expires_at - p.claimed_at).toBe(5 * MINUTE);
      } else {
        expect(p.customer_mobile ?? null).toBeNull(); // no details until a claim
        expect(p.customer_name ?? null).toBeNull();
        expect(p.reward_code ?? null).toBeNull();
      }
      expect(p.customer_email).toBe('');
      expect(p.createdAt <= NOW).toBe(true);
      expect(NOW - p.createdAt).toBeLessThan(29 * 24 * 60 * MINUTE); // inside the scratch-card TTL
      const campaign = p.campaign_id;
      expect(p.createdAt >= campaign.startDate && p.createdAt < campaign.endDate).toBe(true);
      const storeIds = campaign.assignedStores.map((s) => String(s.storeId));
      if (String(p.merchant_id) === retailerId) {
        expect(storeIds).toContain(String(p.store_id));
        expect(p.distance_from_store).toBeLessThanOrEqual(250); // inside the geofence
      } else {
        expect(String(p.store_id)).toBe(storeIds[0]); // wholesale: first store, no geofence
        expect(p.distance_from_store).toBeNull();
      }
      if (p.revealed_at) expect(p.revealed_at - p.createdAt).toBeLessThan(5 * MINUTE); // scratched in time
      if (p.status !== 'revealed') continue;
      // One claim per mobile per campaign every 15 minutes.
      const key = `${campaign._id}:${p.customer_mobile}`;
      if (lastPlay.has(key)) expect(p.claimed_at - lastPlay.get(key)).toBeGreaterThanOrEqual(15 * MINUTE);
      lastPlay.set(key, p.claimed_at);
    }
  });

  it('has a public customer-journey campaign anyone can play now', async () => {
    const owner = await merchantOf('wholesaler');
    const journey = await Campaign.findOne({ campaignName: DEMO_JOURNEY_CAMPAIGN_NAME }).lean();
    expect(String(journey._id)).toBe(summary.journeyCampaignId);
    expect(String(journey.merchantId)).toBe(String(owner._id)); // Wholesale: no geofence
    expect(journey.status).toBe('active');
    expect(journey.startDate <= NOW && NOW < journey.endDate).toBe(true);
    expect(journey.remaining_scratch_cards).toBeGreaterThan(90000);
    for (const range of await Range.find({ campaignId: journey._id }).lean()) {
      expect(range.rewards.some((r) => r.isActive && !r.quantityEnabled)).toBe(true); // can't run out
    }
  });

  it('can be cleared without reseeding (plans kept)', async () => {
    const result = await clearDemo();
    expect(result.database).toBe('jest_seed_demo');
    for (const Model of [Account, Store, Campaign, CustomerParticipation, LuckyDrawCampaign, Notification]) {
      expect(await Model.countDocuments()).toBe(0);
    }
    expect(await SubscriptionPlan.countDocuments()).toBe(2);
    await expect(clearDemo({ connection: { name: 'scratchx_pro', db: mongoose.connection.db } })).rejects.toThrow('is not a demo database');
  });

  it('is the same after a reset, and the reset clears everything else', async () => {
    const snapshot = async () => ({
      campaigns: (await Campaign.find().sort({ campaignName: 1 }).lean()).map((c) => `${c.campaignName}:${c.used_scratch_cards}:${c.redeemed_scratch_cards}`),
      customers: (await CustomerParticipation.find().sort({ createdAt: 1 }).lean()).map((p) => `${p.customer_name}:${p.customer_mobile}`),
    });
    const first = await snapshot();
    await mongoose.connection.db.collection('leads').insertOne({ junk: true });
    await mongoose.connection.db.collection('sessions').insertOne({ junk: true });

    await seedDemo({ now: NOW, dataset: 'full' });
    expect(await snapshot()).toEqual(first);
    expect(await mongoose.connection.db.collection('leads').countDocuments()).toBe(0);
    expect(await mongoose.connection.db.collection('sessions').countDocuments()).toBe(0);
    expect(await Account.countDocuments()).toBe(2);
  }, 60000);
});
