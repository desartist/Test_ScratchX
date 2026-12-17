/**
 * Renewals and retention (P1 step 4): renewal groups, at-risk retailers, the retailer's
 * 30/15/7-day reminders (once each), renewal tasks for whoever looks after the retailer, and
 * the Super Distributor's "remind now" and "follow up" actions.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/emailService', () => ({
  ...jest.requireActual('@/lib/emailService'),
  sendRenewalReminderEmail: jest.fn().mockResolvedValue({ success: true }),
}));

import { requireAuth } from '@/lib/auth';
import { sendRenewalReminderEmail } from '@/lib/emailService';
import Account from '@/models/accountModel';
import Subscription from '@/models/subscriptionModel';
import Task from '@/models/taskModel';
import Notification from '@/models/notificationModel';
import Campaign from '@/models/campaignModel';
import CustomerParticipation from '@/models/customerParticipationModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { listNetworkRetailers } from '@/lib/services/network/networkReadService';
import { computeNetworkMetrics } from '@/lib/services/network/metrics';
import {
  reminderWindow,
  renewalState,
  sendDueRenewalReminders,
  createRenewalTasks,
  closeSettledRenewalTasks,
} from '@/lib/services/network/renewalService';
import { POST as remindPOST } from '@/app/api/super-distributor/retailers/[id]/renewal-reminder/route';
import { POST as tasksPOST } from '@/app/api/tasks/route';

const DAY = 864e5;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `r${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const plan = (merchant, daysLeft, extra = {}) =>
  Subscription.create({
    ownerType: 'merchant',
    ownerId: merchant._id,
    merchantId: merchant._id,
    planType: 'SMART',
    status: 'active',
    unlimitedScratches: { isActive: true, validUntil: new Date(Date.now() + daysLeft * DAY) },
    ...extra,
  });

let sd;
let dist;
let kiran;
let shop;
beforeEach(async () => {
  requireAuth.mockReset();
  sendRenewalReminderEmail.mockClear();
  sd = await make('Super_Distributor');
  dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  kiran = await make('Sales_Executive', { parentId: dist._id, superDistributorId: sd._id });
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Kochi Mart' } });
});

describe('renewal groups', () => {
  it('windows and states', () => {
    expect([31, 30, 16, 15, 8, 7, 1, 0].map(reminderWindow)).toEqual([null, '30', '30', '15', '15', '7', '7', null]);
    const now = new Date();
    const sub = (d) => ({ status: 'active', unlimitedScratches: { validUntil: new Date(now.getTime() + d * DAY) } });
    expect(renewalState(sub(5), { now }).group).toBe('due_7');
    expect(renewalState(sub(40), { now }).group).toBe(null);
    expect(renewalState(sub(-3), { now, graceDays: 15 }).group).toBe('grace');
    expect(renewalState(sub(-20), { now, graceDays: 15 }).group).toBe('lapsed');
    expect(renewalState({ ...sub(5), status: 'trial' }, { now }).group).toBe(null);
  });

  it('the retailer list: Renewals (7/15/30), Expired (grace/lapsed) and At risk', async () => {
    const other = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Fresh Basket' } });
    const ended = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Old Shop' } });
    const quiet = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Quiet Shop' } });
    await plan(shop, 5);
    await plan(other, 20);
    await plan(ended, -40);
    await plan(quiet, 200);
    await Campaign.collection.insertOne({ merchantId: quiet._id, status: 'active', name: 'Diwali' });
    await CustomerParticipation.collection.insertOne({ merchant_id: quiet._id, createdAt: new Date(Date.now() - 45 * DAY) });

    const scope = await getNetworkScope(sd);
    const res = await listNetworkRetailers(scope, { tab: 'renewals' });
    expect(res.counts).toMatchObject({ renewals: 2, expired: 1, at_risk: 1, renewalGroups: { due_7: 1, due_15: 0, due_30: 1, grace: 0, lapsed: 1 } });
    expect(res.retailers.map((r) => r.businessName)).toEqual(['Kochi Mart', 'Fresh Basket']);
    expect(res.retailers[0].renewal).toEqual({ daysLeft: 5, group: 'due_7' });
    const risk = await listNetworkRetailers(scope, { tab: 'at_risk' });
    expect(risk.retailers.map((r) => r.businessName)).toEqual(['Quiet Shop']);
    expect((await listNetworkRetailers(scope, { tab: 'expired' })).retailers[0].renewal.group).toBe('lapsed');

    // A recent customer takes them off the list; the dashboard counts at-risk too.
    expect((await computeNetworkMetrics(scope)).attention.atRisk).toBe(1);
    await CustomerParticipation.collection.insertOne({ merchant_id: quiet._id, createdAt: new Date() });
    expect((await listNetworkRetailers(scope, { tab: 'at_risk' })).total).toBe(0);
  });
});

describe('reminders to retailers', () => {
  it('once per window: 30, then 15, then 7; renewed retailers are skipped', async () => {
    const sub = await plan(shop, 25);
    const now = new Date();
    expect((await sendDueRenewalReminders({ now })).sent).toBe(1);
    expect((await sendDueRenewalReminders({ now })).sent).toBe(0);
    expect(sendRenewalReminderEmail).toHaveBeenCalledTimes(1);
    const note = await Notification.findOne({ ownerId: shop._id, type: 'renewal_reminder' }).lean();
    expect(note).toMatchObject({ ownerType: 'merchant', actionUrl: '/billing/plans' });

    const later = new Date(now.getTime() + 12 * DAY); // 13 days left
    expect((await sendDueRenewalReminders({ now: later })).sent).toBe(1);
    const muchLater = new Date(now.getTime() + 20 * DAY); // 5 days left
    expect((await sendDueRenewalReminders({ now: muchLater })).sent).toBe(1);
    expect((await Subscription.findById(sub._id).lean()).renewalReminders.map((r) => r.window)).toEqual(['30', '15', '7']);

    // A retailer first seen at 5 days left only gets the 7-day one; one who renewed gets none.
    const late = await make('Merchant', { parentId: dist._id });
    await plan(late, 5);
    const renewed = await make('Merchant', { parentId: dist._id });
    await plan(renewed, 6, { createdAt: new Date(now.getTime() - 400 * DAY) });
    await plan(renewed, 371);
    expect((await sendDueRenewalReminders({ now })).sent).toBe(1);
    expect(await Notification.countDocuments({ ownerId: renewed._id })).toBe(0);
  });
});

describe('renewal tasks', () => {
  it('one per plan, for the Sales Executive who owns the retailer, closed when they renew', async () => {
    await Account.updateOne({ _id: shop._id }, { assignedSalesExecutiveId: kiran._id });
    const sub = await plan(shop, 20);
    const now = new Date();
    expect(await createRenewalTasks({ now })).toEqual({ created: 1 });
    expect(await createRenewalTasks({ now })).toEqual({ created: 0 });
    const task = await Task.findOne({ type: 'renewal' }).lean();
    expect(task).toMatchObject({ title: 'Renewal: Kochi Mart', assignedToRole: 'Sales_Executive', relatedType: 'Account', sourceKey: `renewal:${sub._id}` });
    expect(String(task.superDistributorId)).toBe(String(sd._id));
    expect(Math.round((task.dueAt - sub.unlimitedScratches.validUntil) / DAY)).toBe(-7);
    expect(await Notification.countDocuments({ ownerId: kiran._id, type: 'task_assigned' })).toBe(1);

    await Subscription.updateOne({ _id: sub._id }, { status: 'cancelled' });
    await plan(shop, 385);
    expect(await closeSettledRenewalTasks({ now })).toEqual({ renewed: 1, lapsed: 0 });
    expect(await Task.findById(task._id).lean()).toMatchObject({ status: 'done', outcome: 'Retailer renewed', onTime: true });
  });

  it('goes to the distributor when no Sales Executive; cancelled once lapsed past grace', async () => {
    await plan(shop, 3);
    const now = new Date();
    await createRenewalTasks({ now });
    const task = await Task.findOne({ type: 'renewal' }).lean();
    expect(String(task.assignedTo)).toBe(String(dist._id));
    expect(await closeSettledRenewalTasks({ now: new Date(now.getTime() + 30 * DAY) })).toEqual({ renewed: 0, lapsed: 1 });
  });

  it('a retailer with no distributor gets reminders but no task', async () => {
    const direct = await make('Merchant');
    await plan(direct, 10);
    expect(await createRenewalTasks()).toEqual({ created: 0 });
  });
});

describe('the Super Distributor’s actions', () => {
  it('Remind now: their retailers only, when due, at most once a week', async () => {
    await plan(shop, 10);
    signInAs(sd);
    const first = await remindPOST(req('POST', '/x'), ctx(shop._id));
    expect(first.status).toBe(200);
    expect(sendRenewalReminderEmail).toHaveBeenCalledTimes(1);
    expect((await remindPOST(req('POST', '/x'), ctx(shop._id))).status).toBe(429);

    const fine = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id });
    await plan(fine, 200);
    expect((await remindPOST(req('POST', '/x'), ctx(fine._id))).status).toBe(409);
    const outsider = await make('Merchant', { parentId: (await make('Distributor'))._id });
    await plan(outsider, 10);
    expect((await remindPOST(req('POST', '/x'), ctx(outsider._id))).status).toBe(404);

    signInAs(await make('Super_Admin'));
    expect((await remindPOST(req('POST', `/x?superDistributorId=${sd._id}`), ctx(shop._id))).status).toBe(403);
  });

  it('Follow up: a renewal task for the retailer’s distributor', async () => {
    signInAs(sd);
    const due = new Date(Date.now() + 2 * DAY).toISOString();
    const res = await tasksPOST(req('POST', '/x', { retailerId: String(shop._id), kind: 'renewal', dueAt: due, notes: 'Offer help' }));
    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data).toMatchObject({ type: 'renewal', title: 'Renewal: Kochi Mart', relatedType: 'Account' });
    expect(String(data.assignedTo)).toBe(String(dist._id));

    const outsider = await make('Merchant', { parentId: (await make('Distributor'))._id });
    expect((await tasksPOST(req('POST', '/x', { retailerId: String(outsider._id), kind: 'renewal', dueAt: due }))).status).toBe(400);
  });
});
