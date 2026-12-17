/**
 * Performance reviews and improvement plans (P1 step 9): the Super Distributor reviews a
 * distributor (scorecard copied in), shares it, the distributor acknowledges; an improvement
 * plan's check-ins are tasks that close and reschedule; only their own network; Super_Admin reads.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Task from '@/models/taskModel';
import Notification from '@/models/notificationModel';
import PerformanceReview from '@/models/performanceReviewModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { monthKeyOf } from '@/lib/services/network/metrics';
import { GET as perfGET, POST as perfPOST } from '@/app/api/super-distributor/network/distributors/[id]/performance/route';
import { PATCH as reviewPATCH } from '@/app/api/super-distributor/reviews/[id]/route';
import { PATCH as planPATCH } from '@/app/api/super-distributor/improvement-plans/[id]/route';
import { GET as myGET } from '@/app/api/distributor/performance/route';
import { POST as ackPOST } from '@/app/api/distributor/performance/acknowledge/route';

const DAY = 864e5;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `v${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let sd;
let dist;
let outsider;
beforeAll(async () => {
  await PerformanceReview.init();
  await Task.init();
});
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  dist = await make('Distributor', { profile: { companyName: 'Asha Distributors' } });
  await setDistributorSuperDistributor(dist._id, sd._id);
  outsider = await make('Distributor');
});

describe('reviews', () => {
  it('draft with the scorecard → share → the distributor acknowledges', async () => {
    signInAs(sd);
    const period = monthKeyOf(new Date(), -1);
    const draft = await json(await perfPOST(req('POST', '/x', { kind: 'review', period, strengths: 'Strong renewals' }), ctx(dist._id)));
    expect(draft.status).toBe(201);
    expect(draft.data).toMatchObject({ period, status: 'draft', strengths: 'Strong renewals' });
    expect(Array.isArray(draft.data.scorecard.components)).toBe(true);
    expect(draft.data.scorecard.components.length).toBeGreaterThan(0);
    expect((await perfPOST(req('POST', '/x', { kind: 'review', period }), ctx(dist._id))).status).toBe(409); // one per month

    // The distributor doesn't see drafts.
    signInAs(dist);
    expect((await json(await myGET())).data.reviews).toHaveLength(0);

    signInAs(sd);
    expect((await reviewPATCH(req('PATCH', '/x', { action: 'share' }), ctx(draft.data._id))).status).toBe(400); // no outcome
    const shared = await json(await reviewPATCH(req('PATCH', '/x', { action: 'share', outcome: 'needs_improvement', concerns: 'Activation is low' }), ctx(draft.data._id)));
    expect(shared.data).toMatchObject({ status: 'shared', outcome: 'needs_improvement' });
    expect((await reviewPATCH(req('PATCH', '/x', { action: 'update', strengths: 'x' }), ctx(draft.data._id))).status).toBe(409); // locked
    expect(await Notification.countDocuments({ ownerId: dist._id, title: 'New performance review' })).toBe(1);

    signInAs(dist);
    expect((await json(await myGET())).data.reviews).toHaveLength(1);
    const ack = await json(await ackPOST(req('POST', '/x', { kind: 'review', id: draft.data._id, comment: 'Agreed, working on it' })));
    expect(ack.data).toMatchObject({ status: 'acknowledged', distributorComment: 'Agreed, working on it' });
    expect((await ackPOST(req('POST', '/x', { kind: 'review', id: draft.data._id }))).status).toBe(409);
    expect(await Notification.countDocuments({ ownerId: sd._id, title: 'Review acknowledged' })).toBe(1);
  });

  it('only their own network; future months refused; Super_Admin reads but can’t write', async () => {
    signInAs(sd);
    expect((await perfPOST(req('POST', '/x', { kind: 'review' }), ctx(outsider._id))).status).toBe(404);
    expect((await perfPOST(req('POST', '/x', { kind: 'review', period: monthKeyOf(new Date(), 2) }), ctx(dist._id))).status).toBe(400);
    signInAs(await make('Super_Admin'));
    expect((await perfGET(req('GET', `/x?superDistributorId=${sd._id}`), ctx(dist._id))).status).toBe(200);
    expect((await perfPOST(req('POST', `/x?superDistributorId=${sd._id}`, { kind: 'review' }), ctx(dist._id))).status).toBe(403);
    signInAs(outsider);
    expect((await ackPOST(req('POST', '/x', { kind: 'review', id: String(new Account()._id) }))).status).toBe(404);
  });
});

describe('improvement plans', () => {
  const goals = () => [
    { metric: 'activationRate', target: 70 },
    { metric: 'custom', label: 'Train both Sales Executives on Lucky Draw' },
  ];

  it('set → check-ins are tasks that close and reschedule → close cancels the next', async () => {
    signInAs(sd);
    const endDate = new Date(Date.now() + 60 * DAY).toISOString();
    expect((await perfPOST(req('POST', '/x', { kind: 'plan', title: 'Lift activation', goals: [{ metric: 'activationRate', target: 170 }], endDate }), ctx(dist._id))).status).toBe(400);
    expect((await perfPOST(req('POST', '/x', { kind: 'plan', title: 'Lift activation', goals: [], endDate }), ctx(dist._id))).status).toBe(400);
    const created = await json(await perfPOST(req('POST', '/x', { kind: 'plan', title: 'Lift activation', reason: 'Low activation', goals: goals(), endDate, checkInEveryDays: 14 }), ctx(dist._id)));
    expect(created.status).toBe(201);
    const plan = created.data;
    expect(plan.goals.map((g) => [g.metric, g.label, g.target])).toEqual([
      ['activationRate', 'Campaign activation', 70],
      ['custom', 'Train both Sales Executives on Lucky Draw', null],
    ]);
    expect((await perfPOST(req('POST', '/x', { kind: 'plan', title: 'Another', goals: goals(), endDate }), ctx(dist._id))).status).toBe(409); // one open plan

    let tasks = await Task.find({ relatedId: plan._id }).lean();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ type: 'check_in', status: 'open', assignedToRole: 'Super_Distributor' });
    expect(Math.round((new Date(tasks[0].dueAt) - Date.now()) / DAY)).toBe(14);

    const checked = await json(await planPATCH(req('PATCH', '/x', { action: 'check_in', note: 'Two SEs trained, activation 52%', progress: 40 }), ctx(plan._id)));
    expect(checked.data.checkIns).toHaveLength(1);
    expect(Object.keys(checked.data.checkIns[0].actuals)).toEqual([String(plan.goals[0]._id)]); // measured goals only
    tasks = await Task.find({ relatedId: plan._id }).sort({ createdAt: 1 }).lean();
    expect(tasks.map((t) => [t.status, t.onTime])).toEqual([
      ['done', true],
      ['open', null],
    ]);

    const closed = await json(await planPATCH(req('PATCH', '/x', { action: 'close', status: 'met', note: 'Activation 71%', goals: { [plan.goals[0]._id]: 'met', [plan.goals[1]._id]: 'met' } }), ctx(plan._id)));
    expect(closed.data).toMatchObject({ status: 'met', nextCheckInAt: null });
    expect(closed.data.goals.map((g) => g.status)).toEqual(['met', 'met']);
    expect(await Task.countDocuments({ relatedId: plan._id, status: 'open' })).toBe(0);
    expect((await planPATCH(req('PATCH', '/x', { action: 'check_in', note: 'x' }), ctx(plan._id))).status).toBe(409);

    signInAs(dist);
    const mine = (await json(await myGET())).data;
    expect(mine.plans[0]).toMatchObject({ title: 'Lift activation', status: 'met' });
    expect((await json(await ackPOST(req('POST', '/x', { kind: 'plan', id: plan._id })))).data.acknowledgedAt).toBeTruthy();
  });
});
