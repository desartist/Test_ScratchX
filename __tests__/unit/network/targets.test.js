/**
 * Targets "within limits": distributors' additive targets must add up to at least the
 * Super Distributor's own; none may exceed 2× that distributor's last-3-month average
 * (no history = no cap); rates are 0-100; past months are locked; roles are enforced.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Payment from '@/models/paymentModel';
import BusinessTarget from '@/models/businessTargetModel';
import { getNetworkScope } from '@/lib/services/network/scope';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { setDistributorTargets, setSuperDistributorTargets, targetsView, rollupQuarter, assertEditablePeriod } from '@/lib/services/network/targetService';

const NOW = new Date('2026-12-12T06:30:00Z');
let admin;
let sd;
let scope;
let busy; // averaged ₹3,000/month over Sep-Nov
let fresh; // no history

beforeAll(async () => {
  await BusinessTarget.init();
});

beforeEach(async () => {
  admin = await Account.create({ email: 'a@t.test', name: 'Admin', role: 'Super_Admin', status: 'active' });
  sd = await Account.create({ email: 'sd@t.test', name: 'SD', role: 'Super_Distributor', status: 'active' });
  busy = await Account.create({ email: 'b@t.test', name: 'Busy', role: 'Distributor', status: 'active' });
  fresh = await Account.create({ email: 'f@t.test', name: 'Fresh', role: 'Distributor', status: 'active' });
  for (const d of [busy, fresh]) await setDistributorSuperDistributor(d._id, sd._id);
  const m = await Account.create({ email: 'm@t.test', role: 'Merchant', status: 'active', parentId: busy._id, superDistributorId: sd._id });
  // Sep ₹2,000, Oct ₹3,000, Nov ₹4,000 -> average ₹3,000, cap ₹6,000.
  for (const [at, amount] of [['2026-09-10', 2000], ['2026-10-10', 3000], ['2026-11-10', 4000]]) {
    await Payment.collection.insertOne({ merchantId: m._id, subscriptionId: new mongoose.Types.ObjectId(), amount, totalAmount: amount, status: 'success', createdAt: new Date(`${at}T05:00:00Z`) });
  }
  scope = await getNetworkScope(sd);
});

const set = (metric, rows, period = '2026-12') => setDistributorTargets(sd, scope, period, metric, rows, { now: NOW });

describe('Super_Admin sets Super Distributor targets', () => {
  it('saves, clears with null, and refuses anyone else or unknown metrics', async () => {
    const { after } = await setSuperDistributorTargets(admin, sd._id, '2026-12', { revenue: 8000, renewalRate: 90 }, { now: NOW });
    expect(after).toEqual({ revenue: 8000, renewalRate: 90 });
    const cleared = await setSuperDistributorTargets(admin, sd._id, '2026-12', { renewalRate: null }, { now: NOW });
    expect(cleared.after).toEqual({ revenue: 8000 });
    await expect(setSuperDistributorTargets(sd, sd._id, '2026-12', { revenue: 1 }, { now: NOW })).rejects.toThrow(/Only ScratchX/);
    await expect(setSuperDistributorTargets(admin, sd._id, '2026-12', { luck: 1 }, { now: NOW })).rejects.toThrow(/Unknown target/);
    await expect(setSuperDistributorTargets(admin, sd._id, '2026-12', { renewalRate: 120 }, { now: NOW })).rejects.toThrow(/over 100/);
  });
});

describe('within limits', () => {
  it('caps a target at 2× the 3-month average, with no cap for a distributor with no history', async () => {
    await expect(set('revenue', [{ distributorId: busy._id, value: 6001 }])).rejects.toMatchObject({
      code: 'TARGET_LIMITS',
      details: [expect.objectContaining({ distributorId: String(busy._id), message: expect.stringMatching(/limit of ₹6,000/) })],
    });
    await expect(set('revenue', [{ distributorId: busy._id, value: 6000 }, { distributorId: fresh._id, value: 50000 }])).resolves.toBeTruthy();
  });

  it('requires the network’s targets to add up to the Super Distributor’s own', async () => {
    await setSuperDistributorTargets(admin, sd._id, '2026-12', { revenue: 10000 }, { now: NOW });
    await expect(set('revenue', [{ distributorId: busy._id, value: 5000 }, { distributorId: fresh._id, value: 4000 }])).rejects.toThrow(
      /add up to ₹9,000, below your own target of ₹10,000/
    );
    await set('revenue', [{ distributorId: busy._id, value: 5000 }, { distributorId: fresh._id, value: 5000 }]);
    // Lowering one later is checked against the saved others too.
    await expect(set('revenue', [{ distributorId: fresh._id, value: 1000 }])).rejects.toThrow(/add up to ₹6,000/);
  });

  it('saves nothing when any row fails', async () => {
    await expect(set('revenue', [{ distributorId: fresh._id, value: 100 }, { distributorId: busy._id, value: 999999 }])).rejects.toThrow();
    expect(await BusinessTarget.countDocuments()).toBe(0);
  });

  it('keeps rates to 0-100 and has no sum rule for them', async () => {
    await setSuperDistributorTargets(admin, sd._id, '2026-12', { renewalRate: 90 }, { now: NOW });
    await expect(set('renewalRate', [{ distributorId: busy._id, value: 101 }])).rejects.toThrow(/over 100/);
    await expect(set('renewalRate', [{ distributorId: busy._id, value: 80 }])).resolves.toBeTruthy();
  });

  it('refuses past months, far-future months, other networks and non-Super Distributors', async () => {
    await expect(set('revenue', [{ distributorId: busy._id, value: 1 }], '2026-11')).rejects.toThrow(/past months/);
    await expect(set('revenue', [{ distributorId: busy._id, value: 1 }], '2028-01')).rejects.toThrow(/12 months ahead/);
    const outsider = await Account.create({ email: 'o@t.test', role: 'Distributor', status: 'active' });
    await expect(set('revenue', [{ distributorId: outsider._id, value: 1 }])).rejects.toMatchObject({ statusCode: 404 });
    await expect(setDistributorTargets(busy, scope, '2026-12', 'revenue', [{ distributorId: fresh._id, value: 1 }], { now: NOW })).rejects.toThrow(
      /Only a Super Distributor/
    );
    await expect(set('newDistributors', [{ distributorId: busy._id, value: 1 }])).rejects.toThrow(/Unknown distributor target/);
  });
});

describe('the targets view and roll-ups', () => {
  it('shows own targets, each distributor’s targets and limits', async () => {
    await setSuperDistributorTargets(admin, sd._id, '2026-12', { revenue: 6000 }, { now: NOW });
    await set('revenue', [{ distributorId: busy._id, value: 6000 }]);
    const view = await targetsView(scope, '2026-12', { now: NOW });
    expect(view).toMatchObject({ editable: true, multiplier: 2, own: { revenue: 6000 }, averageOver: ['2026-11', '2026-10', '2026-09'] });
    const row = view.distributors.find((d) => d.name === 'Busy');
    expect(row.targets).toEqual({ revenue: 6000 });
    expect(row.limits.revenue).toEqual({ average: 3000, cap: 6000 });
    expect((await targetsView(scope, '2026-10', { now: NOW })).editable).toBe(false);
  });

  it('rolls quarters up: sums for additive metrics, averages for rates', () => {
    expect(rollupQuarter([{ revenue: 100, renewalRate: 80 }, { revenue: 200, renewalRate: 90 }, { revenue: 300 }])).toEqual({ revenue: 600, renewalRate: 85 });
  });

  it('knows which months are editable', () => {
    expect(() => assertEditablePeriod('2026-12', NOW)).not.toThrow();
    expect(() => assertEditablePeriod('2027-12', NOW)).not.toThrow();
    expect(() => assertEditablePeriod('2026-13', NOW)).toThrow(/Month must look like/);
  });
});
