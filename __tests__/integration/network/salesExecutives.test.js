/**
 * Sales Executives switched on (P1 step 2): Distributors and Sales Executives both create
 * leads; a Sales Executive sees only their own retailers and performance; their notifications
 * have their own owner type; the Super Distributor sees overdue follow-ups per executive.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Notification from '@/models/notificationModel';
import { SALES_EXECUTIVE_ENABLED } from '@/lib/featureFlags';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { listNetworkSalesExecutives } from '@/lib/services/network/networkReadService';
import { salesExecutivePerformance } from '@/lib/services/network/salesExecutivePerformance';
import { POST as createLead } from '@/app/api/distributor/leads/route';
import { GET as myRetailersGET } from '@/app/api/sales-executive/retailers/route';
import { GET as myPerformanceGET } from '@/app/api/sales-executive/performance/route';
import { GET as notificationsGET } from '@/app/api/notifications/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `se${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const DAY = 864e5;

let sd;
let distributor;
let kiran;
let other;
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  distributor = await make('Distributor');
  await setDistributorSuperDistributor(distributor._id, sd._id);
  kiran = await make('Sales_Executive', { parentId: distributor._id, superDistributorId: sd._id });
  other = await make('Sales_Executive', { parentId: distributor._id, superDistributorId: sd._id });
});

const newLead = { businessName: 'Kochi Mart', ownerName: 'Ravi', phone: '9000000001' };

it('the feature is on', () => {
  expect(SALES_EXECUTIVE_ENABLED).toBe(true);
});

describe('creating leads', () => {
  it('Distributors and Sales Executives both can; retailers can’t', async () => {
    signInAs(distributor);
    expect((await createLead(req('POST', '/x', newLead))).status).toBe(201);
    signInAs(kiran);
    const mine = await json(await createLead(req('POST', '/x', newLead)));
    expect(mine.status).toBe(201);
    expect(String(mine.lead.assignedTo)).toBe(String(kiran._id)); // self-assigned
    expect(String(mine.lead.distributorId)).toBe(String(distributor._id));
    signInAs(await make('Merchant'));
    expect((await createLead(req('POST', '/x', newLead))).status).toBe(403);
  });
});

describe('a Sales Executive’s own pages', () => {
  it('My Retailers shows only the retailers they own, masked', async () => {
    await make('Merchant', { parentId: distributor._id, superDistributorId: sd._id, assignedSalesExecutiveId: kiran._id, phone: '9876501234', profile: { storeName: 'Mine Shop' } });
    await make('Merchant', { parentId: distributor._id, superDistributorId: sd._id, assignedSalesExecutiveId: other._id, profile: { storeName: 'Their Shop' } });
    signInAs(kiran);
    const res = await json(await myRetailersGET(req('GET', '/x')));
    expect(res.data.retailers.map((r) => r.businessName)).toEqual(['Mine Shop']);
    expect(res.data.retailers[0].phone).toBe('******1234');
    signInAs(distributor);
    expect((await myRetailersGET(req('GET', '/x'))).status).toBe(403);
  });

  it('My Performance counts their leads, conversions and follow-ups', async () => {
    const now = new Date();
    const base = { distributorId: distributor._id, createdBy: distributor._id, ownerName: 'O', phone: '1' };
    await Lead.create({ ...base, businessName: 'A', assignedTo: kiran._id, status: 'Contacted', nextFollowUpDate: new Date(now.getTime() - DAY) });
    await Lead.create({ ...base, businessName: 'B', assignedTo: kiran._id, status: 'Meeting Scheduled', nextFollowUpDate: new Date(now.getTime() + 2 * 3600e3) });
    await Lead.create({ ...base, businessName: 'C', assignedTo: kiran._id, status: 'Converted', convertedAt: now });
    await Lead.create({ ...base, businessName: 'D', assignedTo: kiran._id, status: 'Lost', lostReason: 'x' });
    await Lead.create({ ...base, businessName: 'E', assignedTo: other._id, status: 'Contacted', nextFollowUpDate: new Date(now.getTime() - DAY) });

    const p = await salesExecutivePerformance(await getNetworkScope(kiran), { now });
    expect(p.leads).toMatchObject({ total: 4, open: 2, won: 1, lost: 1, meetings: 1, conversionRate: 25 });
    expect(p.followUps).toMatchObject({ overdue: 1, dueToday: 1 });
    expect(p.thisMonth.converted).toBe(1);

    signInAs(kiran);
    expect((await myPerformanceGET()).status).toBe(200);
    signInAs(sd);
    expect((await myPerformanceGET()).status).toBe(403);

    // The Super Distributor sees overdue follow-ups per executive.
    const rows = await listNetworkSalesExecutives(await getNetworkScope(sd), { now });
    expect(rows.find((r) => String(r._id) === String(kiran._id))).toMatchObject({ overdueFollowUps: 1, leadCount: 4, convertedCount: 1 });
    expect(rows.find((r) => String(r._id) === String(other._id)).overdueFollowUps).toBe(1);
  });
});

describe('notifications', () => {
  it('are filed and read under sales_executive', async () => {
    await Notification.create({ ownerId: kiran._id, ownerType: 'sales_executive', type: 'other', title: 'Hi', message: 'm' });
    await Notification.create({ ownerId: kiran._id, ownerType: 'merchant', type: 'other', title: 'Old', message: 'm' });
    signInAs(kiran);
    const res = await notificationsGET(Object.assign(req('GET', '/api/notifications'), { nextUrl: new URL('http://localhost/api/notifications') }));
    const body = await res.json();
    const titles = (body.notifications || body.data?.notifications || []).map((n) => n.title);
    expect(titles).toEqual(['Hi']);
  });
});
