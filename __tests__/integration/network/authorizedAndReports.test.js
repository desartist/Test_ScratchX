/**
 * P1 step 14: "Authorized" access (contacts, outstanding payments) switched by ScratchX with a
 * reason; revenue by Sales Executive and the 30-day forecast; the new CSV reports; lead-assigned
 * notices; escalations in "Requires attention"; contact edits only when authorized.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Payment from '@/models/paymentModel';
import Subscription from '@/models/subscriptionModel';
import SupportTicket from '@/models/supportTicketModel';
import Notification from '@/models/notificationModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { computeNetworkRevenue, computeNetworkMetrics } from '@/lib/services/network/metrics';
import { revenueForecast } from '@/lib/services/network/forecastService';
import { createRequest } from '@/lib/services/approvals/approvalService';
import { PATCH as adminSdPATCH } from '@/app/api/admin/super-distributors/[id]/route';
import { GET as retailersGET } from '@/app/api/super-distributor/network/retailers/route';
import { GET as outstandingGET } from '@/app/api/super-distributor/outstanding-payments/route';
import { GET as sdReportGET } from '@/app/api/super-distributor/reports/[type]/route';
import { GET as distReportGET } from '@/app/api/distributor/reports/[type]/route';
import { GET as adminReportGET } from '@/app/api/admin/reports/[type]/route';
import { PATCH as leadPATCH } from '@/app/api/distributor/leads/[id]/route';
import { POST as sdLeadPOST } from '@/app/api/super-distributor/leads/route';

const DAY = 864e5;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `au${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) => new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const ctx = (p) => ({ params: Promise.resolve(p) });

let admin;
let sd;
let dist;
let kiran;
let shop;
beforeAll(async () => {
  await Payment.init();
  await Payment.collection.dropIndex('transactionId_1').catch(() => {}); // being fixed separately
});
beforeEach(async () => {
  requireAuth.mockReset();
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  dist = await make('Distributor', { profile: { companyName: 'Asha Distributors' } });
  await setDistributorSuperDistributor(dist._id, sd._id);
  kiran = await make('Sales_Executive', { parentId: dist._id, superDistributorId: sd._id });
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, assignedSalesExecutiveId: kiran._id, name: 'Ravi Kumar', phone: '9876543210', profile: { storeName: 'Kochi Mart' } });
});

describe('authorized access', () => {
  it('contacts are masked until ScratchX authorizes them (with a reason, audited); Super_Admin’s view follows', async () => {
    signInAs(sd);
    let res = await json(await retailersGET(req('GET', '/x')));
    expect(res.data.retailers[0]).toMatchObject({ ownerName: 'Ravi ****', phone: '******3210' });

    signInAs(admin);
    expect((await adminSdPATCH(req('PATCH', '/x', { canViewContacts: true }), ctx({ id: String(sd._id) }))).status).toBe(400); // no reason
    expect((await adminSdPATCH(req('PATCH', '/x', { canViewContacts: true, reason: 'Signed NDA' }), ctx({ id: String(sd._id) }))).status).toBe(200);
    expect(await PlatformAuditLog.countDocuments({ action: 'Authorized contacts', reason: 'Signed NDA' })).toBe(1);

    signInAs(sd);
    res = await json(await retailersGET(req('GET', '/x')));
    expect(res.data.retailers[0]).toMatchObject({ ownerName: 'Ravi Kumar', phone: '9876543210' });
    const csv = await (await sdReportGET(req('GET', '/x'), ctx({ type: 'retailers' }))).text();
    expect(csv).toContain('9876543210');
    signInAs(admin);
    expect((await json(await retailersGET(req('GET', `/x?superDistributorId=${sd._id}`)))).data.retailers[0].phone).toBe('9876543210');
  });

  it('outstanding payments: refused until authorized; then checkouts unpaid for 24 hours', async () => {
    signInAs(sd);
    expect((await outstandingGET(req('GET', '/x'))).status).toBe(403);
    await Account.updateOne({ _id: sd._id }, { 'profile.canViewOutstandingPayments': true });
    const old = new Date(Date.now() - 3 * DAY);
    await Payment.collection.insertMany([
      { merchantId: shop._id, amount: 2099, totalAmount: 2099, status: 'created', metadata: { planType: 'CORE' }, createdAt: old },
      { merchantId: shop._id, amount: 2999, totalAmount: 2999, status: 'created', createdAt: new Date() }, // too recent
      { merchantId: shop._id, amount: 2099, totalAmount: 2099, status: 'success', createdAt: old }, // paid
    ]);
    const res = await json(await outstandingGET(req('GET', '/x')));
    expect(res.data).toMatchObject({ count: 1, total: 2099 });
    expect(res.data.rows[0]).toMatchObject({ retailer: 'Kochi Mart', distributor: 'Asha Distributors', plan: 'CORE', daysAgo: 3 });
  });
});

describe('revenue', () => {
  it('by Sales Executive, and the 30-day forecast worked out by hand', async () => {
    const sub = await Subscription.create({ ownerType: 'merchant', ownerId: shop._id, merchantId: shop._id, planType: 'SMART', status: 'active', unlimitedScratches: { isActive: true, validUntil: new Date(Date.now() + 10 * DAY) } });
    await Payment.create({ merchantId: shop._id, subscriptionId: sub._id, amount: 2999, totalAmount: 2999, status: 'success' });
    const other = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'No SE Shop' } });
    await Payment.create({ merchantId: other._id, subscriptionId: (await Subscription.create({ ownerType: 'merchant', ownerId: other._id, planType: 'CORE', status: 'active' }))._id, amount: 2099, totalAmount: 2099, status: 'success' });

    const scope = await getNetworkScope(sd);
    const rev = await computeNetworkRevenue(scope);
    expect(rev.bySalesExecutive.map((r) => [r.name, r.revenue, r.retailers])).toEqual([
      [kiran.name, 2999, 1],
      ['No Sales Executive', 2099, 1],
    ]);

    const base = { distributorId: dist._id, createdBy: dist._id, ownerName: 'O', phone: '1' };
    await Lead.create({ ...base, businessName: 'A', status: 'Negotiation', estimatedValue: 4000 }); // 75% → 3000
    await Lead.create({ ...base, businessName: 'B', status: 'New Lead' }); // 2099 × 5% → 104.95
    await Lead.create({ ...base, businessName: 'C', status: 'Lost', lostReason: 'x', estimatedValue: 9999 }); // closed: none
    const f = await revenueForecast(scope);
    expect(f.pipeline.expected).toBe(3105);
    // Renewal due: Kochi Mart last paid ₹2,999 × default target 85% (no renewals last month) = 2549.15
    expect(f.renewals).toMatchObject({ due: 1, value: 2999, rate: 85, rateSource: 'default_target', expected: 2549 });
    expect(f.total).toBe(5654);
  });
});

describe('reports', () => {
  it('every new CSV is there, for the right people', async () => {
    signInAs(sd);
    for (const type of ['earnings', 'payouts', 'renewals', 'campaigns', 'tasks', 'tickets']) {
      const res = await sdReportGET(req('GET', '/x'), ctx({ type }));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/csv');
    }
    signInAs(dist);
    for (const type of ['earnings', 'tasks']) expect((await distReportGET(req('GET', '/x'), ctx({ type }))).status).toBe(200);
    expect((await adminReportGET(req('GET', '/x'), ctx({ type: 'commissions' }))).status).toBe(403);
    signInAs(admin);
    for (const type of ['commissions', 'payouts']) expect((await adminReportGET(req('GET', '/x'), ctx({ type }))).status).toBe(200);
  });
});

describe('notices and attention', () => {
  it('lead assigned → the Sales Executive or distributor is told; escalations show in Requires attention', async () => {
    const lead = await Lead.create({ distributorId: dist._id, createdBy: dist._id, businessName: 'Calicut Mart', ownerName: 'O', phone: '1', status: 'Contacted' });
    signInAs(dist);
    await leadPATCH(req('PATCH', '/x', { assignedTo: String(kiran._id) }), ctx({ id: String(lead._id) }));
    expect(await Notification.countDocuments({ ownerId: kiran._id, ownerType: 'sales_executive', type: 'lead_assigned' })).toBe(1);
    signInAs(sd);
    await sdLeadPOST(req('POST', '/x', { distributorId: String(dist._id), businessName: 'Thrissur Mart', ownerName: 'O', phone: '9000000002' }));
    expect(await Notification.countDocuments({ ownerId: dist._id, ownerType: 'distributor', type: 'lead_assigned' })).toBe(1);

    const t = { requesterId: dist._id, requesterRole: 'Distributor', subject: 's', description: 'd', networkSuperDistributorId: sd._id, distributorId: dist._id };
    await SupportTicket.create([{ ...t, level: 'scratchx', escalatedAt: new Date(), status: 'Open' }, { ...t, level: 'network', status: 'Open' }, { ...t, level: 'scratchx', escalatedAt: new Date(), status: 'Resolved' }]);
    const m = await computeNetworkMetrics(await getNetworkScope(sd));
    expect(m.attention).toMatchObject({ openEscalations: 1, ticketsWithNetwork: 1 });
  });

  it('a retailer’s owner name and phone can be corrected only by an authorized Super Distributor', async () => {
    const asked = await createRequest(sd, { type: 'RETAILER_EDIT', payload: { merchantId: String(shop._id), phone: '9000011111' }, reason: 'x' }).catch((e) => e);
    expect(asked.statusCode).toBe(400); // not authorized: the phone isn't a change it may make
    await Account.updateOne({ _id: sd._id }, { 'profile.canViewContacts': true });
    const ok = await createRequest(sd, { type: 'RETAILER_EDIT', payload: { merchantId: String(shop._id), phone: '9000011111', email: 'x@y.z' }, reason: 'x' });
    expect(ok.payload).toEqual({ merchantId: String(shop._id), phone: '9000011111' }); // never the email
  });
});
