/**
 * Network metrics against a fixed network whose answers are worked out by hand
 * (docs/super-distributor.md, D1-D5). "Now" is 12 Dec 2026 (IST).
 *
 *   Distributor A (active)    m1  CORE  Aug 2026 → Aug 2027  paid ₹2,400  campaign live
 *                             m2  SMART 5 Dec 2026 → Dec 2027 paid ₹3,600  no campaign (new this month)
 *                             m4  old: Nov 2025 → 20 Nov 2026, paid ₹1,200, renewed 28 Nov 2026 (paid ₹1,200)
 *   Distributor B (active)    m3  trial only
 *                             m5  Nov 2025 → 10 Nov 2026, paid ₹1,200, not renewed
 *   Distributor C (suspended) nothing
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Subscription from '@/models/subscriptionModel';
import Payment from '@/models/paymentModel';
import Campaign from '@/models/campaignModel';
import { getNetworkScope } from '@/lib/services/network/scope';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import {
  computeNetworkMetrics,
  computeNetworkRevenue,
  resolvePeriod,
  istMonth,
  renewalRate,
  cachedNetworkMetrics,
  invalidateNetworkMetrics,
} from '@/lib/services/network/metrics';

const NOW = new Date('2026-12-12T06:30:00Z'); // 12 Dec 2026, 12:00 IST
const d = (iso) => new Date(iso);
let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `m${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

// Raw inserts keep the exact dates (Mongoose would stamp createdAt with "now").
async function sub(merchant, { start, until, status = 'active', planType = 'CORE', cancelledAt = null }) {
  const _id = new mongoose.Types.ObjectId();
  await Subscription.collection.insertOne({
    _id, merchantId: merchant._id, ownerType: 'merchant', ownerId: merchant._id, planType, status, billingCycle: 'one-time',
    purchaseDate: d(start), createdAt: d(start), cancelledAt: cancelledAt ? d(cancelledAt) : null,
    unlimitedScratches: { isActive: true, validUntil: d(until) },
  });
  return _id;
}
const pay = (merchant, subscriptionId, amount, at, status = 'success') =>
  Payment.collection.insertOne({ merchantId: merchant._id, subscriptionId, amount, totalAmount: amount, status, createdAt: d(at), updatedAt: d(at) });

let scope;
let a;
beforeEach(async () => {
  invalidateNetworkMetrics();
  const sd = await make('Super_Distributor');
  a = await make('Distributor', { profile: { companyName: 'A' } });
  const b = await make('Distributor', { profile: { companyName: 'B' } });
  const c = await make('Distributor', { profile: { companyName: 'C' } });
  for (const x of [a, b, c]) await setDistributorSuperDistributor(x._id, sd._id);
  await Account.updateOne({ _id: c._id }, { status: 'suspended' });
  const under = (dist) => ({ parentId: dist._id, superDistributorId: sd._id });
  const [m1, m2, m3, m4, m5] = await Promise.all([
    make('Merchant', under(a)), make('Merchant', under(a)), make('Merchant', under(b)), make('Merchant', under(a)), make('Merchant', under(b)),
  ]);
  await pay(m1, await sub(m1, { start: '2026-08-10T05:00:00Z', until: '2027-08-10T05:00:00Z' }), 2400, '2026-08-10T05:00:00Z');
  await pay(m2, await sub(m2, { start: '2026-12-05T05:00:00Z', until: '2027-12-05T05:00:00Z', planType: 'SMART' }), 3600, '2026-12-05T05:00:00Z');
  await sub(m3, { start: '2026-12-01T05:00:00Z', until: '2026-12-15T05:00:00Z', status: 'trial' });
  await pay(m4, await sub(m4, { start: '2025-11-20T05:00:00Z', until: '2026-11-20T05:00:00Z', status: 'cancelled', cancelledAt: '2026-11-28T05:00:00Z' }), 1200, '2025-11-20T05:00:00Z');
  await pay(m4, await sub(m4, { start: '2026-11-28T05:00:00Z', until: '2027-11-28T05:00:00Z' }), 1200, '2026-11-28T05:00:00Z');
  await pay(m5, await sub(m5, { start: '2025-11-10T05:00:00Z', until: '2026-11-10T05:00:00Z', status: 'expired' }), 1200, '2025-11-10T05:00:00Z');
  await Payment.collection.insertOne({ merchantId: m5._id, amount: 999, totalAmount: 999, status: 'failed', createdAt: d('2026-12-01T05:00:00Z') });
  await Campaign.collection.insertOne({ merchantId: m1._id, status: 'active', name: 'Diwali' });
  scope = await getNetworkScope(sd);
});

describe('IST periods', () => {
  it('uses IST month boundaries', () => {
    const dec = istMonth(NOW);
    expect(dec.key).toBe('2026-12');
    expect(dec.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(istMonth(NOW, -12).key).toBe('2025-12');
    expect(resolvePeriod('quarter', NOW).start.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(() => resolvePeriod('decade', NOW)).toThrow(/period must be/);
  });
});

describe('computeNetworkMetrics (this month)', () => {
  let m;
  beforeEach(async () => {
    m = await computeNetworkMetrics(scope, { period: 'this_month', now: NOW });
  });

  it('D1: MRR, ARR and growth', () => {
    // Dec: 2400/12 + 3600/12 + 1200/12 (m4 renewed) = 200 + 300 + 100
    expect(m.mrr).toMatchObject({ value: 600, arr: 7200, month: '2026-12' });
    // Nov: m1 200 + m4 old 100 + m4 new 100 + m5 100 = 500
    expect(m.mrr.previous).toBe(500);
    expect(m.mrr.growth).toBe(20);
    expect(m.mrr.listPricedSubscriptions).toBe(0);
  });

  it('D2: paying retailers, and new ones this month', () => {
    expect(m.payingRetailers).toEqual({ total: 3, newInPeriod: 1, retailers: 5 });
  });

  it('D3: active distributors (payment or new paying retailer in 30 days, status active)', () => {
    expect(m.distributors).toMatchObject({ total: 3, active: 1, activeRate: 33.3, windowDays: 30 });
    expect(m.attention.inactiveDistributors).toBe(1); // B; C is suspended, not "inactive"
  });

  it('D4: activation', () => {
    expect(m.activation).toEqual({ rate: 33.3, activated: 1, paying: 3 });
    expect(m.attention.awaitingFirstCampaign).toBe(2);
  });

  it('D5: nothing falls due in December', () => {
    expect(m.renewal).toEqual({ due: 0, renewed: 0, rate: null });
  });

  it('6 months of revenue (failed payments excluded)', () => {
    expect(m.revenueSeries.map((x) => x.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(m.revenueSeries.map((x) => x.revenue)).toEqual([0, 2400, 0, 0, 1200, 3600]);
  });

  it('per distributor', () => {
    const rowA = m.byDistributor.find((x) => x.name === 'A');
    expect(rowA).toMatchObject({ retailers: 3, payingRetailers: 3, activationRate: 33.3, revenue: 3600, active: true });
  });
});

describe('last month', () => {
  it('D5: one of two November renewals happened within 15 days', async () => {
    const m = await computeNetworkMetrics(scope, { period: 'last_month', now: NOW });
    expect(m.renewal).toEqual({ due: 2, renewed: 1, rate: 50 });
    expect(m.mrr).toMatchObject({ value: 500, month: '2026-11' });
  });

  it('renewalRate honours the grace window', () => {
    const subs = [
      { _id: 1, ownerId: 'x', purchaseDate: d('2025-11-01'), unlimitedScratches: { validUntil: d('2026-11-01') } },
      { _id: 2, ownerId: 'x', purchaseDate: d('2026-11-20'), unlimitedScratches: { validUntil: d('2027-11-20') } },
    ];
    const nov = istMonth(d('2026-11-15'));
    expect(renewalRate(subs, nov.start, nov.end, 15).renewed).toBe(0); // 19 days late
    expect(renewalRate(subs, nov.start, nov.end, 30).renewed).toBe(1);
  });
});

describe('computeNetworkRevenue', () => {
  it('splits new, renewal and add-on, and ranks distributors', async () => {
    const dec = await computeNetworkRevenue(scope, { period: 'this_month', now: NOW });
    expect(dec.revenue).toEqual({ total: 3600, previous: 1200, growth: 200 });
    expect(dec.split).toEqual({ new: 3600, renewal: 0, addon: 0 });
    expect(dec.byDistributor[0]).toMatchObject({ name: 'A', revenue: 3600, new: 3600 });
    const nov = await computeNetworkRevenue(scope, { period: 'last_month', now: NOW });
    expect(nov.split).toEqual({ new: 0, renewal: 1200, addon: 0 });
    expect(nov.series.find((x) => x.month === '2026-11').mrr).toBe(500);
  });
});

describe('licence-assigned subscriptions', () => {
  it('count at the plan list price before GST', async () => {
    const dist = await Account.findOne({ 'profile.companyName': 'A' });
    const m6 = await make('Merchant', { parentId: dist._id, superDistributorId: dist.superDistributorId });
    await sub(m6, { start: '2026-12-01T05:00:00Z', until: '2027-12-01T05:00:00Z', planType: 'SMART' }); // no payment
    invalidateNetworkMetrics();
    const m = await computeNetworkMetrics(scope, { now: NOW });
    expect(m.mrr.value).toBe(600 + 250); // 2999 / 12 = 249.9
    expect(m.mrr.listPricedSubscriptions).toBe(1);
    // Revenue is still only money actually paid.
    expect((await computeNetworkRevenue(scope, { now: NOW })).revenue.total).toBe(3600);
  });
});

describe('scope and cache', () => {
  it('counts nothing outside the network', async () => {
    const outsider = await make('Merchant', { parentId: (await make('Distributor'))._id });
    await pay(outsider, await sub(outsider, { start: '2026-12-02T05:00:00Z', until: '2027-12-02T05:00:00Z' }), 99999, '2026-12-02T05:00:00Z');
    const m = await computeNetworkMetrics(scope, { now: NOW });
    expect(m.mrr.value).toBe(600);
  });

  it('serves from cache until invalidated', async () => {
    let calls = 0;
    const compute = async () => ++calls;
    await cachedNetworkMetrics(scope, 'x', 'this_month', compute);
    await cachedNetworkMetrics(scope, 'x', 'this_month', compute);
    expect(calls).toBe(1);
    invalidateNetworkMetrics(scope.superDistributorId);
    await cachedNetworkMetrics(scope, 'x', 'this_month', compute);
    expect(calls).toBe(2);
    expect(a).toBeTruthy();
  });
});
