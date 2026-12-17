/**
 * The commission ledger (P1 step 7), with hand-worked figures:
 *   CORE plan payment ₹2,099 before GST (₹377.82 GST) · distributor rate 10% · override 2%
 *   → direct ₹209.90 to the distributor, override ₹41.98 to the Super Distributor.
 *   SMART licence (list price ₹2,999) · override 2% → ₹59.98.
 * Written once per source; refunds reverse; add-ons and non-retailer payments earn nothing;
 * a distributor's own totals never include its Super Distributor's override.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Commission from '@/models/commissionModel';
import Payment from '@/models/paymentModel';
import Subscription from '@/models/subscriptionModel';
import PlatformSettings from '@/models/platformSettingsModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import {
  recordPlanPaymentCommissions,
  recordLicenceOverride,
  reversePaymentCommissions,
  backfillCommissions,
  periodOf,
} from '@/lib/services/network/commissionLedger';
import { earningsSummary } from '@/lib/services/network/earningsService';
import { POST as adminPaymentPOST, PATCH as adminPaymentPATCH } from '@/app/api/admin/payments/route';
import { GET as distributorCommissionsGET } from '@/app/api/distributor/commissions/route';
import { GET as sdEarningsGET } from '@/app/api/super-distributor/earnings/route';
import { GET as statementGET } from '@/app/api/earnings/statement/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `k${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject ? a.toObject() : a, error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  await Commission.init(); // the unique sourceKey index, as db:sync-indexes builds it
});

let sd;
let dist;
let shop;
let admin;
beforeEach(async () => {
  requireAuth.mockReset();
  await PlatformSettings.deleteMany({});
  sd = await make('Super_Distributor', { profile: { overrideCommissionRate: 2 } });
  dist = await make('Distributor', { profile: { commissionRate: 10, companyName: 'Asha Distributors' } });
  await setDistributorSuperDistributor(dist._id, sd._id);
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Kochi Mart' } });
  admin = await make('Super_Admin');
});

const plan = (merchant, extra = {}) =>
  Subscription.create({ ownerType: 'merchant', ownerId: merchant._id, merchantId: merchant._id, planType: 'CORE', status: 'active', ...extra });
const paid = async (merchant, extra = {}) => {
  const sub = await plan(merchant);
  return Payment.create({ merchantId: merchant._id, subscriptionId: sub._id, amount: 2099, tax: 377.82, totalAmount: 2476.82, status: 'success', transactionId: `T${++seq}`, ...extra });
};

describe('plan payments', () => {
  it('direct to the distributor and override to the Super Distributor, before GST, once', async () => {
    const p = await paid(shop);
    expect((await recordPlanPaymentCommissions(p._id)).created).toBe(2);
    expect((await recordPlanPaymentCommissions(p._id)).created).toBe(0); // a retry writes nothing
    const lines = await Commission.find({ paymentId: p._id }).sort({ kind: 1 }).lean();
    expect(lines.map((l) => [l.kind, String(l.distributorId), l.salesAmount, l.commissionRate, l.totalEarning, l.status])).toEqual([
      ['direct', String(dist._id), 2099, 10, 209.9, 'pending'],
      ['override', String(sd._id), 2099, 2, 41.98, 'pending'],
    ]);
    expect(lines[1]).toMatchObject({ earnerRole: 'Super_Distributor', basis: 'payment', planType: 'CORE', period: periodOf(p.createdAt) });
    expect(String(lines[1].sourceDistributorId)).toBe(String(dist._id));
  });

  it('platform default rate; no override without a rate or a Super Distributor', async () => {
    await PlatformSettings.create({ defaultCommissionRate: 5 });
    await Account.updateOne({ _id: dist._id }, { 'profile.commissionRate': null });
    await Account.updateOne({ _id: sd._id }, { 'profile.overrideCommissionRate': null });
    const p = await paid(shop);
    await recordPlanPaymentCommissions(p._id);
    const lines = await Commission.find({ paymentId: p._id }).lean();
    expect(lines.map((l) => [l.kind, l.totalEarning])).toEqual([['direct', 104.95]]);

    const lone = await make('Distributor', { profile: { commissionRate: 8 } });
    const p2 = await paid(await make('Merchant', { parentId: lone._id }));
    await recordPlanPaymentCommissions(p2._id);
    expect((await Commission.find({ paymentId: p2._id }).lean()).map((l) => l.kind)).toEqual(['direct']);
  });

  it('nothing for add-ons, failed payments, retailers with no distributor, or distributors’ own payments', async () => {
    const addon = await Payment.create({ merchantId: shop._id, amount: 500, totalAmount: 590, status: 'success', transactionId: `T${++seq}` });
    expect(await recordPlanPaymentCommissions(addon._id)).toEqual({ skipped: 'Not a plan payment' });
    expect(await recordPlanPaymentCommissions((await paid(shop, { status: 'failed' }))._id)).toEqual({ skipped: 'Payment has not succeeded' });
    expect(await recordPlanPaymentCommissions((await paid(await make('Merchant')))._id)).toEqual({ skipped: 'No distributor' });
    const distSub = await Subscription.create({ ownerType: 'distributor', ownerId: dist._id, planType: 'CORE', status: 'active' });
    const own = await Payment.create({ merchantId: dist._id, subscriptionId: distSub._id, amount: 2099, totalAmount: 2476.82, status: 'success', transactionId: `T${++seq}` });
    expect(await recordPlanPaymentCommissions(own._id)).toEqual({ skipped: 'Not a retailer’s payment' });
    expect(await Commission.countDocuments()).toBe(0);
  });

  it('a line from before the ledger counts as the direct line', async () => {
    const p = await paid(shop);
    await Commission.collection.insertOne({ distributorId: dist._id, merchantId: shop._id, paymentId: p._id, salesAmount: 2099, commissionAmount: 200, totalEarning: 200, status: 'paid' });
    expect((await recordPlanPaymentCommissions(p._id)).created).toBe(1);
    // The old line (no kind) stands in for the direct line; only the override is added.
    expect((await Commission.find({ paymentId: p._id }).lean()).map((l) => l.kind || 'legacy').sort()).toEqual(['legacy', 'override']);
  });
});

describe('licence-assigned plans', () => {
  it('override only, on the list price before GST, once', async () => {
    const sub = await plan(shop, { planType: 'SMART', distributorId: dist._id });
    expect((await recordLicenceOverride(sub._id)).created).toBe(1);
    expect((await recordLicenceOverride(sub._id)).created).toBe(0);
    const [line] = await Commission.find({ subscriptionId: sub._id }).lean();
    expect(line).toMatchObject({ kind: 'override', basis: 'licence_list_price', salesAmount: 2999, commissionRate: 2, totalEarning: 59.98 });
    expect(await Commission.countDocuments({ kind: 'direct' })).toBe(0);
  });
});

describe('refunds', () => {
  it('reverse each line; already-paid lines come off the next payout; totals net to zero', async () => {
    const p = await paid(shop);
    await recordPlanPaymentCommissions(p._id);
    await Commission.updateOne({ paymentId: p._id, kind: 'override' }, { status: 'paid' });
    expect((await reversePaymentCommissions(p._id)).reversed).toBe(2);
    expect((await reversePaymentCommissions(p._id)).reversed).toBe(0);
    const reversals = await Commission.find({ kind: 'reversal' }).sort({ totalEarning: 1 }).lean();
    expect(reversals.map((r) => [r.totalEarning, r.status])).toEqual([
      [-209.9, 'pending'],
      [-41.98, 'approved'],
    ]);
    expect((await earningsSummary(dist._id)).total).toBe(0);
    expect(await earningsSummary(sd._id)).toMatchObject({ total: 0, paid: 41.98, approved: -41.98 });
  });
});

describe('the admin payment routes record and reverse commission', () => {
  it('manual plan payment earns; refund reverses', async () => {
    const sub = await plan(shop);
    signInAs(admin);
    const res = await adminPaymentPOST(req('POST', '/x', { merchantId: String(shop._id), amount: 2099, tax: 377.82, subscriptionId: String(sub._id) }));
    expect(res.status).toBe(201);
    const { payment } = await res.json();
    expect(await Commission.countDocuments({ paymentId: payment._id })).toBe(2);
    await adminPaymentPATCH(req('PATCH', '/x', { id: payment._id, action: 'refund' }));
    expect(await Commission.countDocuments({ paymentId: payment._id, kind: 'reversal' })).toBe(2);
  });
});

describe('reading earnings', () => {
  it('a distributor’s commissions never include the override; the Super Distributor sees theirs; statements', async () => {
    const p = await paid(shop);
    await recordPlanPaymentCommissions(p._id);

    signInAs(dist);
    const mine = await (await distributorCommissionsGET(req('GET', '/api/distributor/commissions'))).json();
    expect(mine.data.summary.totalEarned).toBe(209.9);
    expect(mine.data.commissions).toHaveLength(1);

    signInAs(sd);
    const sdRes = await (await sdEarningsGET(req('GET', `/api/super-distributor/earnings?month=${periodOf(p.createdAt)}`))).json();
    expect(sdRes.data.summary).toMatchObject({ pending: 41.98, accruingThisMonth: 41.98 });
    expect(sdRes.data.lines[0]).toMatchObject({ retailer: 'Kochi Mart', fromDistributor: 'Asha Distributors', kind: 'override', amount: 41.98, disputable: true });
    expect(sdRes.data.subordinates).toBeNull(); // off unless ScratchX allows it
    await PlatformSettings.updateOne({}, { $set: { 'network.sdCanSeeSubordinateEarnings': true } }, { upsert: true });
    const withSubs = await (await sdEarningsGET(req('GET', `/api/super-distributor/earnings?month=${periodOf(p.createdAt)}`))).json();
    expect(withSubs.data.subordinates[0]).toMatchObject({ name: 'Asha Distributors', pending: 209.9 });

    const csv = await (await statementGET(req('GET', `/api/earnings/statement?month=${periodOf(p.createdAt)}&format=csv`))).text();
    expect(csv.split('\n')).toHaveLength(2);
    expect(csv).toContain('Override,Plan payment,Kochi Mart,Asha Distributors,CORE,2099,2,41.98,pending');
    signInAs(shop);
    expect((await statementGET(req('GET', '/api/earnings/statement'))).status).toBe(403);
  });
});

describe('the backfill', () => {
  it('dry run counts, the real run writes once, and says why it skipped', async () => {
    const p = await paid(shop);
    await Payment.create({ merchantId: shop._id, amount: 99, totalAmount: 99, status: 'success', transactionId: `T${++seq}` }); // add-on: not counted at all
    await plan(shop, { planType: 'SMART', distributorId: dist._id }); // licence plan
    await paid(await make('Merchant')); // no distributor
    const dry = await backfillCommissions({ dryRun: true });
    expect(dry).toMatchObject({ payments: 2, licencePlans: 1, wouldCreate: 3, skipped: { 'No distributor': 1 } });
    expect(await Commission.countDocuments()).toBe(0);
    expect((await backfillCommissions({ dryRun: false })).created).toBe(3);
    expect((await backfillCommissions({ dryRun: false })).created).toBe(0);
    expect(await Commission.countDocuments({ paymentId: p._id })).toBe(2);
  });
});
