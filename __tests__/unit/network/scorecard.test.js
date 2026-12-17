/**
 * Scorecards: weights, the 100% cap, re-normalising "Not scored" components, the weight
 * check, and a live Super Distributor scorecard against targets.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Subscription from '@/models/subscriptionModel';
import Payment from '@/models/paymentModel';
import BusinessTarget from '@/models/businessTargetModel';
import ScorecardSnapshot from '@/models/scorecardSnapshotModel';
import { computeScore, achievement, superDistributorScorecard, scorecardTrend, snapshotMonth } from '@/lib/services/network/scorecard';
import { DEFAULT_SD_WEIGHTS, DEFAULT_DISTRIBUTOR_WEIGHTS, SD_COMPONENTS, DISTRIBUTOR_COMPONENTS, weightsProblem } from '@/lib/network/scorecardConfig';
import { getNetworkScope, systemScopeFor } from '@/lib/services/network/scope';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { invalidateNetworkMetrics } from '@/lib/services/network/metrics';

describe('computeScore', () => {
  const w = { a: 50, b: 30, c: 20 };

  it('weights achievements and caps each at 100%', () => {
    const r = computeScore([{ key: 'a', achievement: 150 }, { key: 'b', achievement: 50 }, { key: 'c', achievement: 100 }], w);
    // 50×100% + 30×50% + 20×100% = 85
    expect(r.score).toBe(85);
    expect(r.renormalised).toBe(false);
    expect(r.components[0]).toMatchObject({ achievement: 100, points: 50, scored: true });
  });

  it('leaves "Not scored" components out and re-normalises the rest', () => {
    const r = computeScore([{ key: 'a', achievement: 80 }, { key: 'b', achievement: null }, { key: 'c', achievement: 60 }], w);
    // (50×80 + 20×60) / 70 = 74.3
    expect(r.score).toBe(74.3);
    expect(r.renormalised).toBe(true);
    expect(r.components[1]).toMatchObject({ scored: false, points: null, effectiveWeight: 0 });
    expect(r.components[0].effectiveWeight).toBe(71.4);
  });

  it('is null when nothing can be scored', () => {
    expect(computeScore([{ key: 'a', achievement: null }], w).score).toBeNull();
  });

  it('achievement = actual ÷ target, capped, null without a target', () => {
    expect(achievement(30, 40)).toBe(75);
    expect(achievement(90, 40)).toBe(100);
    expect(achievement(5, null)).toBeNull();
    expect(achievement(null, 10)).toBeNull();
    expect(achievement(5, 0)).toBeNull();
  });
});

describe('weights', () => {
  it('the spec defaults add up to 100', () => {
    expect(weightsProblem(DEFAULT_SD_WEIGHTS, SD_COMPONENTS)).toBeNull();
    expect(weightsProblem(DEFAULT_DISTRIBUTOR_WEIGHTS, DISTRIBUTOR_COMPONENTS)).toBeNull();
  });

  it('rejects weights that do not add up, are not whole, or name unknown parts', () => {
    expect(weightsProblem({ ...DEFAULT_DISTRIBUTOR_WEIGHTS, revenue: 40 }, DISTRIBUTOR_COMPONENTS)).toMatch(/add up to 105/);
    expect(weightsProblem({ ...DEFAULT_DISTRIBUTOR_WEIGHTS, revenue: 34.5, leadConversion: 10.5 }, DISTRIBUTOR_COMPONENTS)).toMatch(/whole-number/);
    expect(weightsProblem({ ...DEFAULT_DISTRIBUTOR_WEIGHTS, luck: 0 }, DISTRIBUTOR_COMPONENTS)).toMatch(/Unknown component/);
  });
});

describe('Super Distributor scorecard (live)', () => {
  const NOW = new Date('2026-12-20T06:30:00Z');
  let sd;
  let scope;
  let distributor;

  beforeEach(async () => {
    invalidateNetworkMetrics();
    sd = await Account.create({ email: 'sd@x.test', name: 'SD', role: 'Super_Distributor', status: 'active' });
    const admin = await Account.create({ email: 'ad@x.test', name: 'Admin', role: 'Super_Admin', status: 'active' });
    distributor = await Account.create({ email: 'd@x.test', name: 'D', role: 'Distributor', status: 'active' });
    await setDistributorSuperDistributor(distributor._id, sd._id);
    // One retailer paid ₹6,000 this month for its first subscription, with no campaign yet.
    const m = await Account.create({ email: 'm@x.test', role: 'Merchant', status: 'active', parentId: distributor._id, superDistributorId: sd._id });
    const subId = new mongoose.Types.ObjectId();
    await Subscription.collection.insertOne({
      _id: subId, merchantId: m._id, ownerType: 'merchant', ownerId: m._id, planType: 'CORE', status: 'active',
      purchaseDate: new Date('2026-12-05T05:00:00Z'), createdAt: new Date('2026-12-05T05:00:00Z'),
      unlimitedScratches: { validUntil: new Date('2027-12-05T05:00:00Z') },
    });
    await Payment.collection.insertOne({ merchantId: m._id, subscriptionId: subId, amount: 6000, totalAmount: 6000, status: 'success', createdAt: new Date('2026-12-05T05:00:00Z') });
    const target = (ownerId, ownerRole, metric, value) =>
      BusinessTarget.create({ ownerId, ownerRole, networkSuperDistributorId: sd._id, period: '2026-12', metric, value, setBy: admin._id, setByRole: 'Super_Admin' });
    await target(sd._id, 'Super_Distributor', 'revenue', 12000);
    await target(sd._id, 'Super_Distributor', 'newPayingRetailers', 1);
    await target(distributor._id, 'Distributor', 'revenue', 6000);
    scope = await getNetworkScope(sd);
  });

  it('scores what it can and explains what it can’t', async () => {
    const card = await superDistributorScorecard(scope, '2026-12', { now: NOW });
    const byKey = Object.fromEntries(card.components.map((c) => [c.key, c]));
    expect(byKey.revenueGrowth).toMatchObject({ actual: 6000, target: 12000, achievement: 50, scored: true });
    expect(byKey.retailerAcquisition).toMatchObject({ actual: 1, target: 1, achievement: 100 });
    // Activation uses the default 75% target: 0 of 1 paying retailers have a campaign.
    expect(byKey.activation).toMatchObject({ actual: 0, target: 75, achievement: 0, scored: true });
    expect(byKey.retention).toMatchObject({ scored: false, notScoredReason: 'Nothing to measure this month' });
    expect(byKey.networkExpansion).toMatchObject({ scored: false, notScoredReason: 'No target set' });
    // Compliance (P1 step 11): nothing against the network, so 100.
    expect(byKey.compliance).toMatchObject({ scored: true, achievement: 100 });
    // The distributor: revenue 100% (35), activation 0% (15) -> 35/50 = 70.
    expect(card.distributors[0].score).toBe(70);
    expect(byKey.distributorPerformance).toMatchObject({ achievement: 70, scored: true });
    // SD: revenue 50%×20 + acquisition 100%×15 + distributors 70%×15 + activation 0%×10
    // + compliance 100%×5 = 40.5, over 65 = 62.3
    expect(card.score).toBe(62.3);
    expect(card.renormalised).toBe(true);
  });

  it('stores monthly snapshots and uses them for the trend', async () => {
    const result = await snapshotMonth('2026-11', { now: NOW, scopeFor: systemScopeFor });
    expect(result.written).toBe(2); // the Super Distributor and its distributor
    await ScorecardSnapshot.updateOne({ ownerId: sd._id, period: '2026-11' }, { score: 42 });
    const trend = await scorecardTrend(scope, '2026-12', { now: NOW });
    expect(trend.map((t) => t.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(trend[4]).toEqual({ month: '2026-11', score: 42, source: 'snapshot' });
    expect(trend[5]).toMatchObject({ month: '2026-12', source: 'live', score: 62.3 }); // includes Compliance (step 11)
  });
});
