/**
 * Dashboard, revenue, CSV reports and the admin network overview: 401 / 403 / 200, scope,
 * masked exports and formula-safe CSV cells.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import mongoose from 'mongoose';
import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Subscription from '@/models/subscriptionModel';
import Payment from '@/models/paymentModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { invalidateNetworkMetrics } from '@/lib/services/network/metrics';
import { GET as dashboardGET } from '@/app/api/super-distributor/dashboard/route';
import { GET as revenueGET } from '@/app/api/super-distributor/revenue/route';
import { GET as reportGET } from '@/app/api/super-distributor/reports/[type]/route';
import { GET as adminNetworkGET } from '@/app/api/admin/network/route';

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `n${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const get = (url) => new Request(`http://localhost${url}`);
const params = (value) => ({ params: Promise.resolve(value) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

async function paidRetailer(distributor, sd, amount, name) {
  const m = await make('Merchant', { parentId: distributor._id, superDistributorId: sd._id, phone: '9876501234', profile: { storeName: name } });
  const subId = new mongoose.Types.ObjectId();
  const now = new Date();
  await Subscription.collection.insertOne({
    _id: subId, merchantId: m._id, ownerType: 'merchant', ownerId: m._id, planType: 'CORE', status: 'active',
    purchaseDate: now, createdAt: now, unlimitedScratches: { validUntil: new Date(now.getTime() + 300 * 864e5) },
  });
  await Payment.collection.insertOne({ merchantId: m._id, subscriptionId: subId, amount, totalAmount: amount, status: 'success', createdAt: now, updatedAt: now });
  return m;
}

let sd;
let otherSd;
beforeEach(async () => {
  requireAuth.mockReset();
  invalidateNetworkMetrics();
  sd = await make('Super_Distributor');
  otherSd = await make('Super_Distributor');
  const mine = await make('Distributor', { profile: { companyName: 'Mine' } });
  const theirs = await make('Distributor', { profile: { companyName: 'Theirs' } });
  await setDistributorSuperDistributor(mine._id, sd._id);
  await setDistributorSuperDistributor(theirs._id, otherSd._id);
  await paidRetailer(mine, sd, 12000, '=HYPERLINK("http://evil")');
  await paidRetailer(theirs, otherSd, 120000, 'Other Shop');
});

describe('access', () => {
  const calls = [
    () => dashboardGET(get('/x')),
    () => revenueGET(get('/x')),
    () => reportGET(get('/x'), params({ type: 'retailers' })),
  ];
  it('401 / 403 / 200', async () => {
    requireAuth.mockResolvedValue({ account: null, error: Response.json({ success: false }, { status: 401 }) });
    for (const call of calls) expect((await call()).status).toBe(401);
    signInAs(await make('Distributor'));
    for (const call of calls) expect((await call()).status).toBe(403);
    signInAs(sd);
    for (const call of calls) expect((await call()).status).toBe(200);
  });

  it('admin network overview is Super_Admin only', async () => {
    signInAs(sd);
    expect((await adminNetworkGET(get('/x'))).status).toBe(403);
  });
});

describe('numbers', () => {
  it('the dashboard counts only the caller’s network', async () => {
    signInAs(sd);
    const res = await json(await dashboardGET(get('/x?period=this_month')));
    expect(res.data.mrr.value).toBe(1000); // 12000 / 12
    expect(res.data.payingRetailers.total).toBe(1);
    expect((await dashboardGET(get('/x?period=forever'))).status).toBe(400);
  });

  it('revenue splits new money', async () => {
    signInAs(sd);
    const res = await json(await revenueGET(get('/x')));
    expect(res.data.revenue.total).toBe(12000);
    expect(res.data.split.new).toBe(12000);
    expect(res.data.byDistributor[0].name).toBe('Mine');
  });

  it('Super_Admin sees every Super Distributor with totals', async () => {
    signInAs(await make('Super_Admin'));
    const res = await json(await adminNetworkGET(get('/x')));
    expect(res.data.totals).toMatchObject({ mrr: 11000, superDistributors: 2 });
    expect(res.data.superDistributors[0].mrr.value).toBe(10000);
  });
});

describe('CSV reports', () => {
  it('exports the network masked, with formulas neutralised', async () => {
    signInAs(sd);
    const res = await reportGET(get('/x'), params({ type: 'retailers' }));
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    const csv = await res.text();
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain('******1234');
    expect(csv).not.toContain('9876501234');
    expect(csv).not.toContain('Other Shop');
  });

  it('knows its report types', async () => {
    signInAs(sd);
    expect((await reportGET(get('/x'), params({ type: 'payroll' }))).status).toBe(404);
    for (const type of ['distributors', 'leads', 'revenue']) {
      expect((await reportGET(get('/x?period=quarter'), params({ type }))).status).toBe(200);
    }
  });
});
