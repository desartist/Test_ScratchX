/**
 * Retailer ownership by Sales Executive: a Distributor assigns its own retailers to its own
 * active Sales Executives (checked on the server, audited); the owner then sees exactly those
 * retailers; status changes stay Super_Admin only.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import { PATCH, GET } from '@/app/api/distributor/merchants/[id]/route';
import { assignRetailerSalesExecutive } from '@/lib/services/network/retailerOwnershipService';
import { getNetworkScope, assertInScope } from '@/lib/services/network/scope';
import { transferSalesExecutive } from '@/lib/services/network/hierarchyService';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `o${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const patch = (id, body) =>
  PATCH(new Request('http://localhost/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: String(id) }),
  });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let distributor;
let other;
let kiran;
let asha;
let retailer;
let othersRetailer;
let othersExecutive;
beforeEach(async () => {
  requireAuth.mockReset();
  distributor = await make('Distributor');
  other = await make('Distributor');
  kiran = await make('Sales_Executive', { parentId: distributor._id });
  asha = await make('Sales_Executive', { parentId: distributor._id, status: 'deactivated' });
  retailer = await make('Merchant', { parentId: distributor._id });
  othersRetailer = await make('Merchant', { parentId: other._id });
  othersExecutive = await make('Sales_Executive', { parentId: other._id });
});

describe('assignRetailerSalesExecutive', () => {
  it('assigns a Distributor’s retailer to its own Sales Executive, and clears it', async () => {
    const result = await assignRetailerSalesExecutive(distributor, retailer._id, kiran._id);
    expect(String(result.after.assignedSalesExecutiveId)).toBe(String(kiran._id));
    expect(String((await Account.findById(retailer._id)).assignedSalesExecutiveId)).toBe(String(kiran._id));
    await assignRetailerSalesExecutive(distributor, retailer._id, null);
    expect((await Account.findById(retailer._id)).assignedSalesExecutiveId).toBeNull();
  });

  it('refuses another Distributor’s Sales Executive, an inactive one, and other retailers', async () => {
    await expect(assignRetailerSalesExecutive(distributor, retailer._id, othersExecutive._id)).rejects.toThrow(/isn’t under this retailer’s distributor/);
    await expect(assignRetailerSalesExecutive(distributor, retailer._id, asha._id)).rejects.toThrow(/isn’t active/);
    await expect(assignRetailerSalesExecutive(distributor, othersRetailer._id, kiran._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assignRetailerSalesExecutive(kiran, retailer._id, kiran._id)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('Super_Admin may assign within the retailer’s own Distributor only', async () => {
    const admin = await make('Super_Admin');
    await expect(assignRetailerSalesExecutive(admin, othersRetailer._id, othersExecutive._id)).resolves.toBeTruthy();
    await expect(assignRetailerSalesExecutive(admin, othersRetailer._id, kiran._id)).rejects.toThrow(/isn’t under/);
  });

  it('becomes the Sales Executive’s scope, and is cleared when they move', async () => {
    await assignRetailerSalesExecutive(distributor, retailer._id, kiran._id);
    const scope = await getNetworkScope(kiran);
    await expect(assertInScope(scope, 'merchant', retailer._id)).resolves.toBeTruthy();
    await transferSalesExecutive(kiran._id, other._id);
    expect((await Account.findById(retailer._id)).assignedSalesExecutiveId).toBeNull();
  });
});

describe('PATCH /api/distributor/merchants/[id]', () => {
  it('lets the Distributor assign, audited, and shows the owner on the detail', async () => {
    signInAs(distributor);
    const res = await json(await patch(retailer._id, { assignedSalesExecutiveId: String(kiran._id) }));
    expect(res.status).toBe(200);
    expect(res.salesExecutive.name).toBe(kiran.name);
    const audit = await PlatformAuditLog.findOne({ module: 'Retailers', targetId: retailer._id }).lean();
    expect(audit).toMatchObject({ adminRole: 'Distributor', after: { assignedSalesExecutiveId: kiran._id } });
    const detail = await json(await GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(retailer._id) }) }));
    expect(detail.merchant.salesExecutive.name).toBe(kiran.name);
  });

  it('returns the reason when refused', async () => {
    signInAs(distributor);
    const res = await json(await patch(retailer._id, { assignedSalesExecutiveId: String(othersExecutive._id) }));
    expect(res.status).toBe(400);
    expect(res.error).toMatch(/isn’t under/);
    expect((await patch(othersRetailer._id, { assignedSalesExecutiveId: String(kiran._id) })).status).toBe(404);
  });

  it('keeps everyone else out, and status changes Super_Admin only', async () => {
    for (const role of ['Merchant', 'Super_Distributor', 'Sales_Executive']) {
      signInAs(await make(role));
      expect((await patch(retailer._id, { assignedSalesExecutiveId: String(kiran._id) })).status).toBe(403);
    }
    signInAs(distributor);
    expect((await patch(retailer._id, { status: 'suspended' })).status).toBe(403);
    signInAs(await make('Super_Admin'));
    expect((await patch(retailer._id, { status: 'suspended' })).status).toBe(200);
  });
});
