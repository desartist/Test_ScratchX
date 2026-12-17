/**
 * Compliance (P1 step 11): automatic flags (outside territory, expired appointment), manual flags
 * (Super Distributor on their distributors, ScratchX on anyone), only ScratchX resolves, document
 * checks and policy rejections, and the Compliance score (100 minus deductions).
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn(), getLoginToken: jest.fn() }));
jest.mock('@/lib/services/auditLogService', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));

import { requireAuth, getLoginToken } from '@/lib/auth';
import Account from '@/models/accountModel';
import ComplianceFlag from '@/models/complianceFlagModel';
import ApprovalRequest from '@/models/approvalRequestModel';
import Notification from '@/models/notificationModel';
import AreaClaim from '@/models/areaClaimModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { sweepExpiredAppointments, complianceMeasures } from '@/lib/services/network/complianceService';
import { createRequest, transition } from '@/lib/services/approvals/approvalService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { superDistributorScorecard } from '@/lib/services/network/scorecard';
import { networkSettings, monthKeyOf } from '@/lib/services/network/metrics';
import { POST as leadPOST } from '@/app/api/distributor/leads/route';
import { PUT as businessPUT } from '@/app/api/settings/business/route';
import { GET as sdFlagsGET, POST as sdFlagsPOST } from '@/app/api/super-distributor/compliance-flags/route';
import { POST as adminFlagPOST } from '@/app/api/admin/compliance-flags/route';
import { PATCH as adminResolvePATCH } from '@/app/api/admin/compliance-flags/[id]/route';
import { POST as docPOST } from '@/app/api/approvals/[id]/documents/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `q${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => {
  const plain = a.toObject ? a.toObject() : a;
  requireAuth.mockResolvedValue({ account: plain, error: null });
  getLoginToken.mockResolvedValue(plain);
};
const req = (method, url, body) => new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let sd;
let asha;
let ravi;
let admin;
beforeAll(async () => {
  await AreaClaim.init();
  await ComplianceFlag.init();
});
beforeEach(async () => {
  requireAuth.mockReset();
  getLoginToken.mockReset();
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  asha = await make('Distributor', { profile: { companyName: 'Asha Distributors' } });
  ravi = await make('Distributor', { profile: { companyName: 'Ravi Traders' } });
  await setDistributorSuperDistributor(asha._id, sd._id);
  await setDistributorSuperDistributor(ravi._id, sd._id);
  const region = await createRegion({ name: 'Kerala', code: `KC${seq}`, states: ['Kerala'] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  await createTerritory({ regionId: region._id, name: 'Kozhikode pins', pincodes: ['673001'], distributorId: ravi._id });
});

describe('automatic flags', () => {
  it('a lead outside its distributor’s territory flags the distributor, once; the Super Distributor is told', async () => {
    signInAs(asha);
    const res = await json(await leadPOST(req('POST', '/x', { businessName: 'Calicut Mart', ownerName: 'O', phone: '9000000001', pincode: '673001' })));
    expect(res.territoryWarning.message).toContain('compliance flag');
    const flags = await ComplianceFlag.find({ accountId: asha._id }).lean();
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ type: 'out_of_territory', severity: 'low', source: 'auto', relatedType: 'Lead', status: 'open' });
    expect(String(flags[0].superDistributorId)).toBe(String(sd._id));
    expect(await Notification.countDocuments({ ownerId: sd._id, type: 'compliance_flag' })).toBe(1);
  });

  it('a retailer editing its own pincode into another territory raises a flag, quietly', async () => {
    const shop = await make('Merchant', { parentId: asha._id, superDistributorId: sd._id });
    signInAs(shop);
    const res = await json(await businessPUT(req('PUT', '/x', { businessName: 'Kochi Mart', address: '1 Road', city: 'Kozhikode', state: 'Kerala', pincode: '673001' })));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res)).not.toContain('territory');
    expect(await ComplianceFlag.countDocuments({ accountId: asha._id, relatedType: 'Account', relatedId: shop._id })).toBe(1);
  });

  it('an ended appointment flags the Super Distributor once per end date', async () => {
    await Account.updateOne({ _id: sd._id }, { 'profile.appointmentEnd': new Date(Date.now() - 864e5) });
    expect((await sweepExpiredAppointments()).raised).toBe(1);
    expect((await sweepExpiredAppointments()).raised).toBe(0);
    expect(await ComplianceFlag.findOne({ accountId: sd._id }).lean()).toMatchObject({ type: 'expired_documents', severity: 'high', accountRole: 'Super_Distributor' });
  });
});

describe('manual flags and resolving', () => {
  it('Super Distributors flag their own distributors; only ScratchX resolves', async () => {
    signInAs(sd);
    const created = await json(await sdFlagsPOST(req('POST', '/x', { accountId: String(asha._id), type: 'complaint', severity: 'high', title: 'Retailer complaint about pricing' })));
    expect(created.status).toBe(201);
    const outsider = await make('Distributor');
    expect((await sdFlagsPOST(req('POST', '/x', { accountId: String(outsider._id), type: 'complaint', title: 'x' }))).status).toBe(404);
    expect((await sdFlagsPOST(req('POST', '/x', { accountId: String(asha._id), type: 'nonsense', title: 'x' }))).status).toBe(400);
    const list = await json(await sdFlagsGET(req('GET', '/x')));
    expect(list.data.flags.map((f) => f.title)).toEqual(['Retailer complaint about pricing']);
    expect(list.data.score).toMatchObject({ openFlags: { high: 1, medium: 0, low: 0 }, score: 90 });

    expect((await adminResolvePATCH(req('PATCH', '/x', { action: 'resolve', reason: 'x' }), { params: Promise.resolve({ id: created.data._id }) })).status).toBe(403);
    signInAs(admin);
    expect((await adminResolvePATCH(req('PATCH', '/x', { action: 'resolve' }), { params: Promise.resolve({ id: created.data._id }) })).status).toBe(400); // no note
    const resolved = await json(await adminResolvePATCH(req('PATCH', '/x', { action: 'resolve', reason: 'Spoke to both; pricing corrected' }), { params: Promise.resolve({ id: created.data._id }) }));
    expect(resolved.data).toMatchObject({ status: 'resolved', resolutionNote: 'Spoke to both; pricing corrected' });
    expect((await adminResolvePATCH(req('PATCH', '/x', { action: 'resolve', reason: 'again' }), { params: Promise.resolve({ id: created.data._id }) })).status).toBe(409);

    // ScratchX can flag a Super Distributor too.
    expect((await adminFlagPOST(req('POST', '/x', { accountId: String(sd._id), type: 'other', title: 'Agreement not uploaded', reason: 'Audit' }))).status).toBe(201);
    signInAs(asha);
    expect((await adminFlagPOST(req('POST', '/x', { accountId: String(sd._id), type: 'other', title: 'x', reason: 'x' }))).status).toBe(403);
  });
});

describe('documents, policy rejections and the score', () => {
  it('rejected documents and policy rejections count; resolved flags stop counting', async () => {
    const r1 = await createRequest(sd, { type: 'SUSPEND_DISTRIBUTOR', payload: { distributorId: String(asha._id) }, reason: 'Missed targets', documents: [{ url: 'https://docs.test/a.pdf', name: 'Notice' }], submit: true });
    signInAs(admin);
    expect((await docPOST(req('POST', '/x', { url: 'https://docs.test/a.pdf', status: 'rejected' }), { params: Promise.resolve({ id: r1._id }) })).status).toBe(400); // needs a note
    const doc = await json(await docPOST(req('POST', '/x', { url: 'https://docs.test/a.pdf', status: 'rejected', note: 'Unsigned' }), { params: Promise.resolve({ id: r1._id }) }));
    expect(doc.data.documents[0]).toMatchObject({ status: 'rejected', reviewNote: 'Unsigned' });
    expect((await docPOST(req('POST', '/x', { url: 'https://nope.test', status: 'verified' }), { params: Promise.resolve({ id: r1._id }) })).status).toBe(404);
    await transition(admin, r1._id, 'reject', { note: 'Not allowed under the agreement', policy: true });
    expect((await ApprovalRequest.findById(r1._id).lean()).rejectedForPolicy).toBe(true);

    await ComplianceFlag.create({ accountId: asha._id, accountRole: 'Distributor', superDistributorId: sd._id, type: 'other', severity: 'medium', source: 'manual', title: 'm' });
    await ComplianceFlag.create({ accountId: asha._id, accountRole: 'Distributor', superDistributorId: sd._id, type: 'other', severity: 'high', source: 'manual', title: 'h', status: 'resolved', resolvedAt: new Date() });

    const scope = await getNetworkScope(sd);
    const settings = await networkSettings();
    const month = monthKeyOf(new Date());
    const m = await complianceMeasures(scope, month, settings);
    // 100 − medium flag 5 − policy rejection 5 − rejected document 3
    expect(m).toMatchObject({ openFlags: { low: 0, medium: 1, high: 0 }, policyRejections: 1, documentsRejected: 1, deductions: 13, score: 87 });

    const card = await superDistributorScorecard(scope, month);
    expect(card.components.find((c) => c.key === 'compliance')).toMatchObject({ scored: true, achievement: 87 });
  });
});
