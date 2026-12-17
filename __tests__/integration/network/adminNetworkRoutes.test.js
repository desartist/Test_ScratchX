/**
 * Super_Admin network routes: 401 / 403 / happy path, a reason on every write, and an
 * audit row for each change.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import AreaClaim from '@/models/areaClaimModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import * as sdRoute from '@/app/api/admin/super-distributors/route';
import * as sdDetailRoute from '@/app/api/admin/super-distributors/[id]/route';
import * as sdDistributorsRoute from '@/app/api/admin/super-distributors/[id]/distributors/route';
import * as regionsRoute from '@/app/api/admin/regions/route';
import * as regionDetailRoute from '@/app/api/admin/regions/[id]/route';
import * as territoriesRoute from '@/app/api/admin/territories/route';
import * as territoryDetailRoute from '@/app/api/admin/territories/[id]/route';
import * as adminDistributorsRoute from '@/app/api/admin/distributors/route';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init()]);
});

let admin;
beforeEach(async () => {
  requireAuth.mockReset();
  admin = await Account.create({ email: 'admin@example.test', name: 'Admin', role: 'Super_Admin', status: 'active' });
  signInAs(admin);
});

function signInAs(account) {
  requireAuth.mockResolvedValue({ account: account.toObject ? account.toObject() : account, error: null });
}
function signedOut() {
  requireAuth.mockResolvedValue({ account: null, error: Response.json({ success: false, error: 'Unauthorized' }, { status: 401 }) });
}
const params = (value) => ({ params: Promise.resolve(value) });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

const newSd = (extra = {}) => ({
  name: 'Ravi Kumar',
  email: 'ravi@example.test',
  password: 'Str0ng!Passw0rd',
  companyName: 'South Partners',
  reason: 'Appointed for the south',
  ...extra,
});

describe('access', () => {
  const calls = [
    () => sdRoute.GET(req('GET', '/api/admin/super-distributors')),
    () => sdRoute.POST(req('POST', '/api/admin/super-distributors', newSd())),
    () => regionsRoute.GET(req('GET', '/api/admin/regions')),
    () => regionsRoute.POST(req('POST', '/api/admin/regions', { name: 'S', code: 'S1', states: ['Goa'], reason: 'x' })),
    () => territoriesRoute.GET(req('GET', '/api/admin/territories')),
  ];

  it('returns 401 when signed out', async () => {
    signedOut();
    for (const call of calls) expect((await call()).status).toBe(401);
  });

  it.each(['Super_Distributor', 'Distributor', 'Merchant'])('returns 403 for a %s', async (role) => {
    signInAs(await Account.create({ email: `${role}@example.test`, role, status: 'active' }));
    for (const call of calls) expect((await call()).status).toBe(403);
  });
});

describe('Super Distributors', () => {
  it('creates one with a reason, audited, and never returns the password', async () => {
    const res = await json(await sdRoute.POST(req('POST', '/api/admin/super-distributors', newSd())));
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({ role: 'Super_Distributor', status: 'active', email: 'ravi@example.test' });
    expect(res.data.password).toBeUndefined();
    const audit = await PlatformAuditLog.findOne({ module: 'Network', action: 'Created Super Distributor' }).lean();
    expect(audit.reason).toBe('Appointed for the south');
  });

  it('rejects a write with no reason', async () => {
    const res = await json(await sdRoute.POST(req('POST', '/api/admin/super-distributors', newSd({ reason: '  ' }))));
    expect(res.status).toBe(400);
    expect(res.error).toMatch(/reason/i);
    expect(await Account.countDocuments({ role: 'Super_Distributor' })).toBe(0);
  });

  it('rejects a weak password and a duplicate email', async () => {
    expect((await sdRoute.POST(req('POST', '/x', newSd({ password: 'short' })))).status).toBe(400);
    await sdRoute.POST(req('POST', '/x', newSd()));
    expect((await sdRoute.POST(req('POST', '/x', newSd()))).status).toBe(409);
  });

  it('suspends one (signing them out) and lists it with counts', async () => {
    const created = (await json(await sdRoute.POST(req('POST', '/x', newSd())))).data;
    const res = await json(
      await sdDetailRoute.PATCH(req('PATCH', '/x', { status: 'suspended', reason: 'Contract paused' }), params({ id: created._id }))
    );
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('suspended');
    const list = await json(await sdRoute.GET(req('GET', '/api/admin/super-distributors?status=suspended')));
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ distributorCount: 0, retailerCount: 0 });
  });

  it('maps distributors to it and takes one off, moving their retailers too', async () => {
    const sd = (await json(await sdRoute.POST(req('POST', '/x', newSd())))).data;
    const distributor = await Account.create({ email: 'd@example.test', role: 'Distributor', status: 'active' });
    const retailer = await Account.create({ email: 'r@example.test', role: 'Merchant', status: 'active', parentId: distributor._id });

    const added = await json(
      await sdDistributorsRoute.POST(req('POST', '/x', { distributorIds: [String(distributor._id)], reason: 'Same city' }), params({ id: sd._id }))
    );
    expect(added.status).toBe(200);
    expect(String((await Account.findById(retailer._id)).superDistributorId)).toBe(String(sd._id));

    const detail = await json(await sdDetailRoute.GET(req('GET', '/x'), params({ id: sd._id })));
    expect(detail.data.distributors).toHaveLength(1);
    expect(detail.data.availableDistributors).toHaveLength(0);

    const removed = await json(
      await sdDistributorsRoute.DELETE(req('DELETE', '/x', { distributorId: String(distributor._id), reason: 'Moved' }), params({ id: sd._id }))
    );
    expect(removed.status).toBe(200);
    expect((await Account.findById(retailer._id)).superDistributorId).toBeNull();
    expect(await PlatformAuditLog.countDocuments({ module: 'Network' })).toBe(3);
  });

  it('404s an unknown id', async () => {
    const res = await sdDetailRoute.GET(req('GET', '/x'), params({ id: '64b000000000000000000000' }));
    expect(res.status).toBe(404);
  });
});

describe('regions and territories', () => {
  it('creates a region, assigns it, and refuses an overlapping one with 409', async () => {
    const sd = (await json(await sdRoute.POST(req('POST', '/x', newSd())))).data;
    const region = await json(
      await regionsRoute.POST(req('POST', '/x', { name: 'South', code: 'south', states: ['Karnataka'], reason: 'New region' }))
    );
    expect(region.status).toBe(201);
    const assigned = await json(
      await regionDetailRoute.PATCH(req('PATCH', '/x', { superDistributorId: sd._id, reason: 'Give to Ravi' }), params({ id: region.data._id }))
    );
    expect(String(assigned.data.superDistributorId)).toBe(String(sd._id));

    const overlap = await json(
      await regionsRoute.POST(req('POST', '/x', { name: 'Deccan', code: 'D1', states: ['karnataka'], reason: 'x' }))
    );
    expect(overlap.status).toBe(409);
    expect(overlap.error).toMatch(/South/);
  });

  it('creates and changes territories inside a region', async () => {
    const region = (await json(await regionsRoute.POST(req('POST', '/x', { name: 'South', code: 'S1', states: ['Kerala'], reason: 'x' })))).data;
    const territory = await json(
      await territoriesRoute.POST(req('POST', '/x', { regionId: region._id, name: 'Kochi', pincodes: ['682001'], reason: 'x' }))
    );
    expect(territory.status).toBe(201);
    const clash = await territoriesRoute.POST(req('POST', '/x', { regionId: region._id, name: 'Ernakulam', pincodes: ['682001'], reason: 'x' }));
    expect(clash.status).toBe(409);

    const off = await json(
      await territoryDetailRoute.PATCH(req('PATCH', '/x', { status: 'inactive', reason: 'Merged' }), params({ id: territory.data._id }))
    );
    expect(off.data.status).toBe('inactive');
    const list = await json(await territoriesRoute.GET(req('GET', `/api/admin/territories?regionId=${region._id}`)));
    expect(list.data).toHaveLength(1);
    // Region created, territory created, territory deactivated.
    expect(await PlatformAuditLog.countDocuments({ module: 'Regions' })).toBe(3);
  });
});

describe('existing distributor routes', () => {
  it('creates a distributor with no parent, audited', async () => {
    const res = await adminDistributorsRoute.POST(
      req('POST', '/x', { name: 'Dee', email: 'dee@example.test', password: 'whatever1' })
    );
    expect(res.status).toBe(201);
    const created = await Account.findOne({ email: 'dee@example.test' });
    expect(created.parentId).toBeNull();
    expect(String(created.createdBy)).toBe(String(admin._id));
    expect(await PlatformAuditLog.countDocuments({ module: 'Distributors', action: 'Created distributor' })).toBe(1);
  });

  it('needs a reason to change a distributor’s status', async () => {
    const distributor = await Account.create({ email: 'd2@example.test', role: 'Distributor', status: 'active' });
    const without = await adminDistributorsRoute.PATCH(req('PATCH', '/x', { id: String(distributor._id), status: 'suspended' }));
    expect(without.status).toBe(400);
    const withReason = await adminDistributorsRoute.PATCH(
      req('PATCH', '/x', { id: String(distributor._id), status: 'suspended', reason: 'Unpaid invoices' })
    );
    expect(withReason.status).toBe(200);
    expect((await PlatformAuditLog.findOne({ module: 'Distributors', targetId: distributor._id })).reason).toBe('Unpaid invoices');
  });
});
