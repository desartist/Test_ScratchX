/**
 * Approval routes: 401 / 403 / happy path. These run on the default standalone test server,
 * which has no transactions, so approving also shows the "not applied, can retry" path.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import ApprovalRequest from '@/models/approvalRequestModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import * as listRoute from '@/app/api/approvals/route';
import * as itemRoute from '@/app/api/approvals/[id]/route';
import { POST as actionPOST } from '@/app/api/approvals/[id]/[action]/route';
import { GET as countsGET } from '@/app/api/approvals/counts/route';
import { GET as typesGET } from '@/app/api/approvals/types/route';

beforeAll(async () => {
  await ApprovalRequest.init();
});

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `q${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const signedOut = () => requireAuth.mockResolvedValue({ account: null, error: Response.json({ success: false }, { status: 401 }) });
const params = (value) => ({ params: Promise.resolve(value) });
const req = (method, body) =>
  new Request('http://localhost/api/approvals', {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const getReq = (url) => new Request(`http://localhost${url}`);
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let admin;
let sd;
let otherSd;
let distributor;
beforeEach(async () => {
  requireAuth.mockReset();
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  otherSd = await make('Super_Distributor');
  distributor = await make('Distributor');
  await setDistributorSuperDistributor(distributor._id, sd._id);
});

const suspendBody = () => ({ type: 'SUSPEND_DISTRIBUTOR', payload: { distributorId: String(distributor._id) }, reason: 'Inactive for 90 days' });

describe('access', () => {
  it('401 when signed out', async () => {
    signedOut();
    expect((await listRoute.GET(getReq('/api/approvals'))).status).toBe(401);
    expect((await listRoute.POST(req('POST', suspendBody()))).status).toBe(401);
    expect((await countsGET()).status).toBe(401);
  });

  it('403 for roles outside the approval system, and for Super_Admin raising a request', async () => {
    signInAs(await make('Merchant'));
    expect((await listRoute.GET(getReq('/api/approvals'))).status).toBe(403);
    signInAs(admin);
    expect((await listRoute.POST(req('POST', suspendBody()))).status).toBe(403);
  });
});

describe('a request end to end', () => {
  it('is raised by the Super Distributor, hidden from others, and decided by Super_Admin only', async () => {
    signInAs(sd);
    const created = await json(await listRoute.POST(req('POST', { ...suspendBody(), submit: true })));
    expect(created.status).toBe(201);
    expect(created.data.status).toBe('under_review');
    const id = created.data._id;

    const mine = await json(await listRoute.GET(getReq('/api/approvals?box=mine')));
    expect(mine.data.total).toBe(1);
    expect((await actionPOST(req('POST', {}), params({ id, action: 'approve' }))).status).toBe(403);

    signInAs(otherSd);
    expect((await itemRoute.GET(getReq('/x'), params({ id }))).status).toBe(404);

    signInAs(admin);
    const inbox = await json(await listRoute.GET(getReq('/api/approvals?status=pending')));
    expect(inbox.data.requests.map((r) => r._id)).toEqual([id]);
    expect((await json(await countsGET())).data).toMatchObject({ pending: 1 });

    const approved = await json(await actionPOST(req('POST', { note: 'OK' }), params({ id, action: 'approve' })));
    expect(approved.status).toBe(200);
    // Standalone test server: no transactions, so nothing was applied and it can be retried.
    expect(approved.data.status).toBe('approved');
    expect(approved.data.executionError).toMatch(/does not support transactions/);
    expect((await Account.findById(distributor._id)).status).toBe('active');
    expect((await json(await countsGET())).data).toMatchObject({ pending: 0, failed: 1 });

    const detail = await json(await itemRoute.GET(getReq('/x'), params({ id })));
    expect(detail.data.typeLabel).toBe('Suspend a distributor');
    expect(detail.data.history.map((h) => h.action)).toEqual(['create', 'submit', 'approve', 'execute_failed']);
  });

  it('rejects unknown actions and a review with no decision', async () => {
    signInAs(sd);
    const { data } = await json(await listRoute.POST(req('POST', suspendBody())));
    expect((await actionPOST(req('POST', {}), params({ id: data._id, action: 'explode' }))).status).toBe(404);
    expect((await actionPOST(req('POST', {}), params({ id: data._id, action: 'review' }))).status).toBe(400);
    const cancelled = await json(await actionPOST(req('POST', {}), params({ id: data._id, action: 'cancel' })));
    expect(cancelled.data.status).toBe('cancelled');
  });

  it('lets the requester edit a draft, with validation', async () => {
    signInAs(sd);
    const { data } = await json(await listRoute.POST(req('POST', suspendBody())));
    const edited = await json(await itemRoute.PATCH(req('PATCH', { reason: 'Updated reason' }), params({ id: data._id })));
    expect(edited.data.reason).toBe('Updated reason');
    const bad = await itemRoute.PATCH(req('PATCH', { documents: [{ url: 'javascript:alert(1)' }] }), params({ id: data._id }));
    expect(bad.status).toBe(400);
  });
});

describe('types', () => {
  it('lists only the types the caller may raise', async () => {
    signInAs(distributor);
    const types = await json(await typesGET());
    expect(Object.keys(types.data).sort()).toEqual([
      'ADD_STORE',
      'COMMISSION_ADJUSTMENT', // step 7
      'DEACTIVATE_ACCOUNT',
      'LEAD_MERGE',
      'REACTIVATE_ACCOUNT',
      'RETAILER_EDIT',
      'SPECIAL_DISCOUNT',
      'SUBSCRIPTION_CANCEL',
      'SUSPEND_RETAILER',
    ]); // step 12 added five
    signInAs(sd);
    expect(Object.keys((await json(await typesGET())).data)).toHaveLength(21); // + CAMPAIGN_PAUSE / CAMPAIGN_RESUME (step 5), COMMISSION_ADJUSTMENT (step 7), seven in step 12
  });
});
