/**
 * Network support and escalation (P1 step 6): who raises, who sees, the Super Distributor's
 * reply / internal note / resolve / escalate / priority request, ScratchX's decision, the
 * notifications, the metrics and the scorecard's operational component.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import SupportTicket from '@/models/supportTicketModel';
import Notification from '@/models/notificationModel';
import Task from '@/models/taskModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { supportMetrics } from '@/lib/services/network/supportService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { operationalMeasures } from '@/lib/services/network/scorecard';
import { istMonth } from '@/lib/services/network/metrics';
import { GET as listGET, POST as createPOST } from '@/app/api/support-tickets/route';
import { GET as oneGET, PATCH as onePATCH } from '@/app/api/support-tickets/[id]/route';
import { PATCH as adminPATCH } from '@/app/api/admin/support-tickets/[id]/route';

const HOUR = 3600e3;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `s${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let sd;
let dist;
let kiran;
let admin;
let otherSd;
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  otherSd = await make('Super_Distributor');
  dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  kiran = await make('Sales_Executive', { parentId: dist._id, superDistributorId: sd._id });
  admin = await make('Super_Admin');
});

const raise = async (who, extra = {}) => {
  signInAs(who);
  const res = await json(await createPOST(req('POST', '/x', { subject: 'QR not scanning', description: 'Retailer Kochi Mart cannot scan', category: 'QR', ...extra })));
  expect(res.status).toBe(201);
  return res.ticket;
};
const patch = async (who, id, body) => {
  signInAs(who);
  return json(await onePATCH(req('PATCH', '/x', body), ctx(id)));
};

describe('raising and seeing tickets', () => {
  it('a Sales Executive’s ticket goes to the Super Distributor; who sees it', async () => {
    const t = await raise(kiran);
    expect(t).toMatchObject({ level: 'network', requesterRole: 'Sales_Executive' });
    expect(String(t.distributorId)).toBe(String(dist._id));
    expect(String(t.networkSuperDistributorId)).toBe(String(sd._id));
    expect(await Notification.countDocuments({ ownerId: sd._id, ownerType: 'super_distributor', type: 'support_update' })).toBe(1);
    expect(await PlatformAuditLog.countDocuments({ module: 'Support' })).toBe(1);

    signInAs(dist);
    expect((await json(await listGET(req('GET', '/api/support-tickets?view=team&status=open')))).total).toBe(1);
    signInAs(sd);
    const net = await json(await listGET(req('GET', '/api/support-tickets?view=network&status=open')));
    expect(net.total).toBe(1);
    expect(net.counts.pendingAtNetwork).toBe(1);
    expect(net.metrics).toMatchObject({ raised: 1, slaHours: 48 });
    signInAs(otherSd);
    expect((await oneGET(req('GET', '/x'), ctx(t._id))).status).toBe(404);
    expect((await json(await listGET(req('GET', '/api/support-tickets?view=network')))).total).toBe(0);
    signInAs(kiran);
    expect((await listGET(req('GET', '/api/support-tickets?view=network'))).status).toBe(400);
  });

  it('a Super Distributor’s own ticket and a lone distributor’s go straight to ScratchX', async () => {
    expect((await raise(sd)).level).toBe('scratchx');
    expect((await raise(await make('Distributor'))).level).toBe('scratchx');
    expect((await raise(await make('Merchant'))).level).toBe('scratchx');
    signInAs(admin);
    expect((await createPOST(req('POST', '/x', { subject: 'a', description: 'b' }))).status).toBe(403);
  });
});

describe('the Super Distributor handles it', () => {
  it('internal notes stay with the Super Distributor; replies notify the requester; resolve at network level', async () => {
    const t = await raise(kiran);
    await patch(sd, t._id, { action: 'reply', message: 'Kiran sounds unsure; check with the distributor', isInternalNote: true });
    const r = await patch(sd, t._id, { action: 'reply', message: 'Try re-printing the QR' });
    expect(r.ticket.status).toBe('In Progress');
    expect(await Notification.countDocuments({ ownerId: kiran._id, ownerType: 'sales_executive', title: 'Reply on your ticket' })).toBe(1);

    signInAs(kiran);
    const seen = (await json(await oneGET(req('GET', '/x'), ctx(t._id)))).ticket;
    expect(seen.replies.map((x) => x.message)).toEqual(['Try re-printing the QR']);
    // The requester can't escalate or resolve on the network's behalf, only their own "Mark resolved".
    expect((await patch(kiran, t._id, { action: 'escalate', escalationType: 'technical', note: 'x' })).status).toBe(403);
    expect((await patch(dist, t._id, { action: 'resolve' })).status).toBe(403);

    const done = await patch(sd, t._id, { action: 'resolve', note: 'Reprinted, works now' });
    expect(done.ticket).toMatchObject({ status: 'Resolved', resolvedByRole: 'Super_Distributor', level: 'network' });
    expect(await Notification.countDocuments({ ownerId: kiran._id, title: 'Your ticket is resolved' })).toBe(1);
    expect((await patch(sd, t._id, { action: 'reply', message: 'more' })).status).toBe(409);
    expect((await patch(kiran, t._id, { action: 'reopen' })).ticket.status).toBe('Open');
  });

  it('escalate to ScratchX, ask for a priority change, ScratchX decides and resolves', async () => {
    const t = await raise(dist);
    expect((await patch(sd, t._id, { action: 'escalate', escalationType: 'nonsense', note: 'x' })).status).toBe(400);
    expect((await patch(sd, t._id, { action: 'escalate', escalationType: 'technical' })).status).toBe(400);
    const esc = await patch(sd, t._id, { action: 'escalate', escalationType: 'technical', note: 'Reprinted twice, still fails' });
    expect(esc.ticket).toMatchObject({ level: 'scratchx', escalationType: 'technical' });
    expect((await patch(sd, t._id, { action: 'escalate', escalationType: 'technical', note: 'again' })).status).toBe(409);
    expect((await patch(sd, t._id, { action: 'resolve' })).status).toBe(409); // ScratchX has it now

    const asked = await patch(sd, t._id, { action: 'request_priority', priority: 'Critical', reason: 'Diwali weekend' });
    expect(asked.ticket.priorityChangeRequested).toMatchObject({ to: 'Critical', status: 'pending' });
    expect((await patch(sd, t._id, { action: 'request_priority', priority: 'High', reason: 'x' })).status).toBe(409);
    // The requester doesn't see the priority request.
    signInAs(dist);
    expect((await json(await oneGET(req('GET', '/x'), ctx(t._id)))).ticket.priorityChangeRequested).toBeUndefined();

    signInAs(admin);
    const decided = await json(await adminPATCH(req('PATCH', '/x', { action: 'priority_decision', accept: true }), ctx(t._id)));
    expect(decided.ticket).toMatchObject({ priority: 'Critical', priorityChangeRequested: { status: 'accepted' } });
    expect(await Notification.countDocuments({ ownerId: sd._id, title: 'Priority change accepted' })).toBe(1);
    expect((await adminPATCH(req('PATCH', '/x', { action: 'priority_decision', accept: true }), ctx(t._id))).status).toBe(409);

    await adminPATCH(req('PATCH', '/x', { action: 'status', status: 'Resolved' }), ctx(t._id));
    const after = await SupportTicket.findById(t._id).lean();
    expect(after).toMatchObject({ status: 'Resolved', resolvedByRole: 'Super_Admin' });
    expect(after.history.map((h) => h.action)).toEqual(['created', 'escalated', 'priority_requested', 'priority_accepted', 'status']);
    expect(await Notification.countDocuments({ ownerId: sd._id, title: /ScratchX resolved an escalated ticket/ })).toBe(1);
  });
});

describe('metrics and the scorecard', () => {
  it('resolved without ScratchX, escalations within SLA, typical time; and the operational score', async () => {
    const month = istMonth(new Date());
    const now = new Date();
    const base = { requesterId: dist._id, requesterRole: 'Distributor', subject: 's', description: 'd', networkSuperDistributorId: sd._id, distributorId: dist._id };
    const at = (h) => new Date(now.getTime() - h * HOUR);
    await SupportTicket.collection.insertMany([
      { ...base, level: 'network', status: 'Resolved', createdAt: at(10), resolvedAt: at(6), resolvedByRole: 'Super_Distributor' }, // 4 h, no ScratchX
      { ...base, level: 'scratchx', status: 'Resolved', createdAt: at(80), escalatedAt: at(70), resolvedAt: at(40), resolvedByRole: 'Super_Admin' }, // 30 h after escalation: within 48
      { ...base, level: 'scratchx', status: 'Open', createdAt: at(120), escalatedAt: at(100) }, // open past SLA: missed
      { ...base, level: 'scratchx', status: 'Open', createdAt: at(3), escalatedAt: at(2) }, // still inside SLA: not counted
    ]);
    const m = await supportMetrics(sd._id, { start: new Date(now.getTime() - 200 * HOUR), end: new Date(now.getTime() + HOUR), slaHours: 48 });
    expect(m).toMatchObject({ resolved: 2, resolvedWithoutScratchX: 1, resolvedWithoutScratchXRate: 50, escalated: 3, escalationsWithinSla: 1, escalationsWithinSlaRate: 50, medianResolutionHours: 22 });

    // Operational score = average of tasks on time and escalations within SLA (this month).
    const taskBase = { type: 'activity', title: 't', assignedTo: dist._id, assignedToRole: 'Distributor', distributorId: dist._id, dueAt: now, status: 'done', completedAt: now };
    await Task.create([{ ...taskBase, onTime: true }, { ...taskBase, onTime: true }, { ...taskBase, onTime: false }, { ...taskBase, onTime: true }]);
    const scope = await getNetworkScope(sd);
    const op = await operationalMeasures(scope, month.key, { escalationSlaHours: 48 });
    expect(op.tasksOnTimeRate).toBe(75);
    expect(op.score).toBe(Math.round(((75 + op.escalationsWithinSlaRate) / 2) * 10) / 10);
  });
});
