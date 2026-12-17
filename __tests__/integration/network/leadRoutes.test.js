/**
 * Lead routes on the new pipeline: stage changes (Lost needs a reason; Converted and Activated
 * aren't picked by hand; old stage names still accepted), list counts with leads not migrated
 * yet, convert → Activated for a live retailer, and the Super Distributor lead routes.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Campaign from '@/models/campaignModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import * as leadsRoute from '@/app/api/distributor/leads/route';
import * as leadRoute from '@/app/api/distributor/leads/[id]/route';
import { POST as convertPOST } from '@/app/api/distributor/leads/[id]/convert/route';
import { POST as sdLeadPOST } from '@/app/api/super-distributor/leads/route';
import { PATCH as sdLeadPATCH } from '@/app/api/super-distributor/leads/[id]/route';
import { GET as funnelGET } from '@/app/api/super-distributor/leads/funnel/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `lr${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (value) => ({ params: Promise.resolve(value) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let distributor;
let lead;
beforeEach(async () => {
  requireAuth.mockReset();
  distributor = await make('Distributor');
  lead = await Lead.create({ distributorId: distributor._id, createdBy: distributor._id, businessName: 'Kochi Mart', ownerName: 'Ravi', phone: '9000000001' });
  signInAs(distributor);
});

const patch = (body) => leadRoute.PATCH(req('PATCH', '/x', body), params({ id: String(lead._id) }));

describe('changing a lead’s stage', () => {
  it('moves through the new stages', async () => {
    const res = await json(await patch({ status: 'Meeting Scheduled' }));
    expect(res.status).toBe(200);
    expect(res.lead.status).toBe('Meeting Scheduled');
  });

  it('needs a reason for Lost, and keeps it', async () => {
    expect((await patch({ status: 'Lost' })).status).toBe(400);
    const res = await json(await patch({ status: 'Lost', lostReason: 'Chose a competitor' }));
    expect(res.lead).toMatchObject({ status: 'Lost', lostReason: 'Chose a competitor' });
  });

  it('still accepts the old names from a page loaded before the change', async () => {
    const res = await json(await patch({ status: 'Not Interested' }));
    expect(res.lead).toMatchObject({ status: 'Lost', lostReason: 'Not interested' });
    expect((await json(await patch({ status: 'Plan Discussed' }))).lead.status).toBe('Negotiation');
  });

  it('won’t pick Converted or Activated by hand, or reopen a won lead', async () => {
    expect((await patch({ status: 'Converted' })).status).toBe(400);
    expect((await patch({ status: 'Activated' })).status).toBe(400);
    await Lead.updateOne({ _id: lead._id }, { status: 'Converted' });
    expect((await patch({ status: 'Contacted' })).status).toBe(409);
  });

  it('answers 400 for a bad pincode', async () => {
    expect((await patch({ pincode: '123' })).status).toBe(400);
    expect((await json(await patch({ pincode: '682001', estimatedValue: '2999', source: 'event' }))).lead).toMatchObject({ pincode: '682001', estimatedValue: 2999, source: 'event' });
  });
});

describe('the leads list', () => {
  it('shows and counts leads not migrated yet under their new stage', async () => {
    await Lead.collection.insertOne({ distributorId: distributor._id, createdBy: distributor._id, businessName: 'Old', ownerName: 'O', phone: '1', status: 'Demo Scheduled', nextFollowUpDate: new Date(), notes: [], timeline: [] });
    const res = await json(await leadsRoute.GET(req('GET', '/api/distributor/leads?status=Meeting%20Scheduled')));
    expect(res.leads.map((l) => l.status)).toEqual(['Meeting Scheduled']);
    expect(res.metrics.byStatus['Meeting Scheduled']).toBe(1);
    expect(res.metrics.demosScheduled).toBe(1);
    expect(res.metrics.followUpsPending).toBe(1);
    const open = await json(await leadsRoute.GET(req('GET', '/api/distributor/leads?status=open')));
    expect(open.leads).toHaveLength(2);
  });
});

describe('converting', () => {
  it('goes straight to Activated when the retailer already runs a campaign', async () => {
    const retailer = await make('Merchant', { parentId: distributor._id });
    await Campaign.collection.insertOne({ merchantId: retailer._id, status: 'active', name: 'Live' });
    const res = await json(await convertPOST(req('POST', '/x', { retailerId: String(retailer._id) }), params({ id: String(lead._id) })));
    expect(res.status).toBe(200);
    expect((await Lead.findById(lead._id).lean()).status).toBe('Activated');
  });
});

describe('Super Distributor lead routes', () => {
  let sd;
  beforeEach(async () => {
    sd = await make('Super_Distributor');
    await setDistributorSuperDistributor(distributor._id, sd._id);
  });

  it('create, move and funnel: 401 / 403 / 2xx, and Super_Admin’s view is read-only', async () => {
    requireAuth.mockResolvedValue({ account: null, error: Response.json({}, { status: 401 }) });
    expect((await sdLeadPOST(req('POST', '/x', {}))).status).toBe(401);
    signInAs(distributor);
    expect((await sdLeadPOST(req('POST', '/x', {}))).status).toBe(403);

    signInAs(sd);
    const created = await json(await sdLeadPOST(req('POST', '/x', { distributorId: String(distributor._id), businessName: 'New Shop', ownerName: 'Asha', phone: '9000000002' })));
    expect(created.status).toBe(201);
    const other = await make('Distributor');
    await setDistributorSuperDistributor(other._id, sd._id);
    const moved = await sdLeadPATCH(req('PATCH', '/x', { distributorId: String(other._id) }), params({ id: created.data._id }));
    expect(moved.status).toBe(200);
    const funnel = await json(await funnelGET(req('GET', '/x')));
    expect(funnel.data.total).toBe(2);

    signInAs(await make('Super_Admin'));
    expect((await sdLeadPOST(req('POST', `/x?superDistributorId=${sd._id}`, { distributorId: String(distributor._id), businessName: 'x', ownerName: 'y', phone: '1' }))).status).toBe(403);
  });
});
