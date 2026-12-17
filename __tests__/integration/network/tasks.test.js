/**
 * Tasks and follow-ups (P1 step 3): lead follow-ups become tasks and close on activity with
 * an on-time flag; tasks go down the chain (Super Distributor → distributor → Sales
 * Executive); each person acts only on their own; the daily job repairs follow-ups and
 * reminds once a day.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Task from '@/models/taskModel';
import Notification from '@/models/notificationModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { syncLeadFollowUp, sweepFollowUpTasks, sendTaskReminders, listTasks, istDay } from '@/lib/services/network/taskService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { computeNetworkMetrics } from '@/lib/services/network/metrics';
import { PATCH as leadPATCH } from '@/app/api/distributor/leads/[id]/route';
import { POST as notePOST } from '@/app/api/distributor/leads/[id]/notes/route';
import { GET as tasksGET, POST as tasksPOST } from '@/app/api/tasks/route';
import { PATCH as taskPATCH } from '@/app/api/tasks/[id]/route';
import { GET as assigneesGET } from '@/app/api/tasks/assignees/route';
import { GET as cronGET } from '@/app/api/cron/network-daily/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `t${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body, headers = {}) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const HOUR = 3600e3;

let sd;
let dist;
let kiran;
let otherDist;
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  dist = await make('Distributor');
  otherDist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  kiran = await make('Sales_Executive', { parentId: dist._id, superDistributorId: sd._id });
});

const leadFor = (extra = {}) =>
  Lead.create({ distributorId: dist._id, createdBy: dist._id, businessName: 'Kochi Mart', ownerName: 'O', phone: '1', status: 'Contacted', ...extra });

describe('lead follow-ups', () => {
  it('setting a follow-up date creates a task; a new date reschedules it', async () => {
    const lead = await leadFor({ assignedTo: kiran._id });
    signInAs(dist);
    const due = new Date(Date.now() + 2 * HOUR);
    expect((await leadPATCH(req('PATCH', '/x', { nextFollowUpDate: due.toISOString() }), ctx(lead._id))).status).toBe(200);
    let tasks = await Task.find({ relatedId: lead._id }).lean();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ type: 'follow_up', status: 'open', assignedToRole: 'Sales_Executive' });
    expect(String(tasks[0].assignedTo)).toBe(String(kiran._id));
    expect(String(tasks[0].superDistributorId)).toBe(String(sd._id));

    const later = new Date(Date.now() + 26 * HOUR);
    await leadPATCH(req('PATCH', '/x', { nextFollowUpDate: later.toISOString() }), ctx(lead._id));
    tasks = await Task.find({ relatedId: lead._id }).lean();
    expect(tasks).toHaveLength(1); // rescheduled, not completed
    expect(tasks[0].dueAt.getTime()).toBe(later.getTime());
    expect(tasks[0].status).toBe('open');
  });

  it('a note completes it on time; the next date becomes a new task', async () => {
    const lead = await leadFor({ assignedTo: kiran._id, nextFollowUpDate: new Date(Date.now() + HOUR) });
    await syncLeadFollowUp(lead);
    signInAs(kiran);
    expect((await notePOST(req('POST', '/x', { message: 'Called, wants a demo' }), ctx(lead._id))).status).toBe(200);
    const done = await Task.findOne({ relatedId: lead._id, status: 'done' }).lean();
    expect(done).toMatchObject({ onTime: true });
    expect(await Task.countDocuments({ relatedId: lead._id, status: 'open' })).toBe(0); // same date: no repeat

    const next = new Date(Date.now() + 48 * HOUR);
    await leadPATCH(req('PATCH', '/x', { nextFollowUpDate: next.toISOString() }), ctx(lead._id));
    expect(await Task.countDocuments({ relatedId: lead._id, status: 'open' })).toBe(1);
  });

  it('a late stage change completes it late; closing the lead cancels a follow-up', async () => {
    const lead = await leadFor({ nextFollowUpDate: new Date(Date.now() - 3 * HOUR) });
    await syncLeadFollowUp(lead);
    signInAs(dist);
    await leadPATCH(req('PATCH', '/x', { status: 'Meeting Scheduled' }), ctx(lead._id));
    expect(await Task.findOne({ relatedId: lead._id }).lean()).toMatchObject({ status: 'done', onTime: false });

    const lead2 = await leadFor({ nextFollowUpDate: new Date(Date.now() + 5 * HOUR) });
    await syncLeadFollowUp(lead2);
    // Lost without other activity counts as activity (stage change): completes, no new task.
    await leadPATCH(req('PATCH', '/x', { status: 'Lost', lostReason: 'Too small' }), ctx(lead2._id));
    expect(await Task.countDocuments({ relatedId: lead2._id, status: 'open' })).toBe(0);

    const lead3 = await leadFor({ nextFollowUpDate: new Date(Date.now() + 5 * HOUR) });
    await syncLeadFollowUp(lead3);
    await leadPATCH(req('PATCH', '/x', { nextFollowUpDate: null }), ctx(lead3._id));
    expect(await Task.findOne({ relatedId: lead3._id }).lean()).toMatchObject({ status: 'cancelled' });
  });

  it('reassigning the lead moves its follow-up', async () => {
    const lead = await leadFor({ nextFollowUpDate: new Date(Date.now() + 5 * HOUR) });
    await syncLeadFollowUp(lead);
    expect(String((await Task.findOne({ relatedId: lead._id }).lean()).assignedTo)).toBe(String(dist._id));
    signInAs(dist);
    await leadPATCH(req('PATCH', '/x', { assignedTo: String(kiran._id) }), ctx(lead._id));
    const t = await Task.findOne({ relatedId: lead._id, status: 'open' }).lean();
    expect(String(t.assignedTo)).toBe(String(kiran._id));
  });

  it('a follow-up can’t be marked done or handed on by hand', async () => {
    const lead = await leadFor({ nextFollowUpDate: new Date(Date.now() + 5 * HOUR) });
    const t = await syncLeadFollowUp(lead);
    signInAs(dist);
    expect((await taskPATCH(req('PATCH', '/x', { action: 'complete' }), ctx(t._id))).status).toBe(409);
    expect((await taskPATCH(req('PATCH', '/x', { action: 'delegate', salesExecutiveId: String(kiran._id) }), ctx(t._id))).status).toBe(409);
  });
});

describe('assigned tasks', () => {
  it('Super Distributor → distributor → Sales Executive, who completes it', async () => {
    signInAs(sd);
    const due = new Date(Date.now() + 5 * HOUR).toISOString();
    // Not straight to a Sales Executive, and not to another network's distributor.
    expect((await tasksPOST(req('POST', '/x', { title: 'Visit', dueAt: due, assignedTo: String(kiran._id) }))).status).toBe(400);
    expect((await tasksPOST(req('POST', '/x', { title: 'Visit', dueAt: due, assignedTo: String(otherDist._id) }))).status).toBe(400);
    const created = await json(await tasksPOST(req('POST', '/x', { title: 'Visit the Kochi shops', dueAt: due, assignedTo: String(dist._id) })));
    expect(created.status).toBe(201);
    expect(await Notification.countDocuments({ ownerId: dist._id, ownerType: 'distributor', type: 'task_assigned' })).toBe(1);
    expect(await PlatformAuditLog.countDocuments({ module: 'Tasks' })).toBe(1);
    const id = created.data._id;

    // Only the assignee acts on it; the assigner can cancel.
    signInAs(kiran);
    expect((await taskPATCH(req('PATCH', '/x', { action: 'complete' }), ctx(id))).status).toBe(404);
    signInAs(dist);
    expect((await taskPATCH(req('PATCH', '/x', { action: 'cancel' }), ctx(id))).status).toBe(403);
    expect((await taskPATCH(req('PATCH', '/x', { action: 'delegate', salesExecutiveId: String(kiran._id) }), ctx(id))).status).toBe(200);
    expect(await Notification.countDocuments({ ownerId: kiran._id, ownerType: 'sales_executive', type: 'task_assigned' })).toBe(1);

    signInAs(kiran);
    const done = await json(await taskPATCH(req('PATCH', '/x', { action: 'complete', outcome: 'Visited 3' }), ctx(id)));
    expect(done.data).toMatchObject({ status: 'done', onTime: true, outcome: 'Visited 3' });
    expect((await taskPATCH(req('PATCH', '/x', { action: 'complete' }), ctx(id))).status).toBe(409);
  });

  it('lists: mine, my team, my network — and not someone else’s', async () => {
    const soon = new Date(Date.now() + 5 * 60e3);
    const base = { type: 'activity', title: 'x', dueAt: soon, distributorId: dist._id, superDistributorId: sd._id };
    await Task.create({ ...base, assignedTo: dist._id, assignedToRole: 'Distributor' });
    await Task.create({ ...base, assignedTo: kiran._id, assignedToRole: 'Sales_Executive' });
    await Task.create({ ...base, assignedTo: otherDist._id, assignedToRole: 'Distributor', distributorId: otherDist._id, superDistributorId: null, dueAt: new Date(Date.now() - HOUR) });

    const bucket = soon < istDay().end ? 'today' : 'upcoming';
    signInAs(kiran);
    expect((await json(await tasksGET(req('GET', `/api/tasks?view=mine&bucket=${bucket}`)))).data.total).toBe(1);
    expect((await tasksGET(req('GET', `/api/tasks?view=network&bucket=${bucket}`))).status).toBe(400);
    signInAs(dist);
    expect((await json(await tasksGET(req('GET', `/api/tasks?view=team&bucket=${bucket}`)))).data.total).toBe(2);
    signInAs(sd);
    const net = (await json(await tasksGET(req('GET', `/api/tasks?view=network&bucket=${bucket}`)))).data;
    expect(net.total).toBe(2);
    expect(net.counts.overdue).toBe(0); // the other network's overdue task isn't here

    signInAs(await make('Merchant'));
    expect((await tasksGET(req('GET', '/api/tasks'))).status).toBe(403);
  });

  it('assignees follow the chain', async () => {
    signInAs(sd);
    const forSd = (await json(await assigneesGET())).data.assignees.map((a) => String(a._id));
    expect(forSd).toEqual([String(dist._id)]);
    signInAs(dist);
    const forDist = (await json(await assigneesGET())).data.assignees;
    expect(forDist.map((a) => a.name)).toEqual(['Me', kiran.name]);
  });
});

describe('the daily job', () => {
  it('needs the secret', async () => {
    const before = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 's3cret';
    expect((await cronGET(req('GET', '/x'))).status).toBe(401);
    expect((await cronGET(req('GET', '/x', undefined, { 'X-Cron-Secret': 'wrong' }))).status).toBe(401);
    expect((await cronGET(req('GET', '/x', undefined, { 'X-Cron-Secret': 's3cret' }))).status).toBe(200);
    delete process.env.CRON_SECRET;
    expect((await cronGET(req('GET', '/x', undefined, { 'X-Cron-Secret': 's3cret' }))).status).toBe(500);
    if (before) process.env.CRON_SECRET = before;
  });

  it('repairs follow-ups and reminds each person once a day', async () => {
    const now = new Date();
    // A lead with a date but no task (e.g. set before this existed), and a task whose lead closed.
    const lead = await leadFor({ nextFollowUpDate: new Date(now.getTime() - HOUR) });
    const closed = await leadFor({ status: 'Lost', lostReason: 'x', nextFollowUpDate: new Date(now.getTime() + HOUR) });
    await Task.create({ type: 'follow_up', title: 'old', assignedTo: dist._id, assignedToRole: 'Distributor', relatedType: 'Lead', relatedId: closed._id, dueAt: new Date(now.getTime() + HOUR) });

    expect(await sweepFollowUpTasks({ now })).toEqual({ created: 1, cancelled: 1 });
    expect(await sweepFollowUpTasks({ now })).toEqual({ created: 0, cancelled: 0 });
    expect(await Task.countDocuments({ relatedId: lead._id, status: 'open' })).toBe(1);

    const first = await sendTaskReminders({ now });
    expect(first.sent).toBe(1);
    const note = await Notification.findOne({ ownerId: dist._id, type: 'task_reminder' }).lean();
    expect(note.message).toContain('1 overdue');
    expect((await sendTaskReminders({ now })).sent).toBe(0); // once a day

    // The Super Distributor's dashboard counts the overdue follow-up.
    const m = await computeNetworkMetrics(await getNetworkScope(sd), { now });
    expect(m.attention.overdueFollowUps).toBe(1);
    const mine = await listTasks(dist.toObject(), { view: 'mine', bucket: 'overdue', now });
    expect(mine.total).toBe(1);
  });
});
