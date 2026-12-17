/**
 * Network scope: a Super Distributor sees only their own network, a second Super
 * Distributor's data answers 404, a Distributor sees nothing outside its own, and
 * unassigned Distributors are visible only to Super_Admin.
 */
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Region from '@/models/regionModel';
import AreaClaim from '@/models/areaClaimModel';
import Subscription from '@/models/subscriptionModel';
import Campaign from '@/models/campaignModel';
import { getNetworkScope, assertInScope } from '@/lib/services/network/scope';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import {
  listNetworkDistributors,
  getNetworkDistributor,
  listNetworkRetailers,
  listNetworkLeads,
  listNetworkSalesExecutives,
  listNetworkTerritories,
  getNetworkRegion,
} from '@/lib/services/network/networkReadService';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init()]);
});

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `s${++seq}@example.test`, name: `${role} Person ${seq}`, role, status: 'active', ...extra });

const DAY = 864e5;

async function buildNetwork(state, pin) {
  const sd = await make('Super_Distributor');
  const distributor = await make('Distributor', { profile: { companyName: `Dist ${state}` } });
  await setDistributorSuperDistributor(distributor._id, sd._id);
  const sdFresh = await Account.findById(distributor._id).lean();
  const executive = await make('Sales_Executive', { parentId: distributor._id, superDistributorId: sdFresh.superDistributorId });
  const retailer = await make('Merchant', {
    parentId: distributor._id,
    superDistributorId: sd._id,
    assignedSalesExecutiveId: executive._id,
    phone: '9876543210',
    profile: { storeName: `Shop ${state}` },
    businessInfo: { city: 'Town', pincode: pin },
  });
  const lead = await Lead.create({ distributorId: distributor._id, assignedTo: executive._id, createdBy: distributor._id, businessName: `Lead ${state}`, ownerName: 'Asha Rao', phone: '9123456789', email: 'asha@shop.in' });
  const region = await createRegion({ name: state, code: state.slice(0, 4).toUpperCase(), states: [state] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  const territory = await createTerritory({ regionId: region._id, name: `${state} T`, pincodes: [pin], distributorId: distributor._id });
  return { sd, distributor, executive, retailer, lead, region, territory };
}

let a;
let b;
let unassigned;
let admin;
beforeEach(async () => {
  a = await buildNetwork('Kerala', '682001');
  b = await buildNetwork('Goa', '403001');
  unassigned = await make('Distributor');
  admin = await make('Super_Admin');
});

const ids = (rows) => rows.map((r) => String(r._id));

describe('getNetworkScope', () => {
  it('gives a Super Distributor only their own network', async () => {
    const scope = await getNetworkScope(a.sd);
    expect(ids(await listNetworkDistributors(scope))).toEqual([String(a.distributor._id)]);
    expect(ids((await listNetworkRetailers(scope)).retailers)).toEqual([String(a.retailer._id)]);
    expect(ids((await listNetworkLeads(scope)).leads)).toEqual([String(a.lead._id)]);
    expect(ids(await listNetworkSalesExecutives(scope))).toEqual([String(a.executive._id)]);
    expect(ids(await listNetworkTerritories(scope))).toEqual([String(a.territory._id)]);
    expect((await getNetworkRegion(scope)).region.name).toBe('Kerala');
  });

  it('answers 404 for anything in another Super Distributor’s network', async () => {
    const scope = await getNetworkScope(a.sd);
    for (const [kind, id] of [
      ['distributor', b.distributor._id],
      ['merchant', b.retailer._id],
      ['lead', b.lead._id],
      ['salesExecutive', b.executive._id],
      ['territory', b.territory._id],
      ['region', b.region._id],
      ['distributor', unassigned._id],
    ]) {
      await expect(assertInScope(scope, kind, id)).rejects.toMatchObject({ statusCode: 404 });
    }
    await expect(getNetworkDistributor(scope, b.distributor._id)).rejects.toMatchObject({ statusCode: 404 });
    // Filters can't be used to reach outside either.
    await expect(listNetworkRetailers(scope, { distributorId: b.distributor._id })).rejects.toMatchObject({ statusCode: 404 });
    await expect(listNetworkRetailers(scope, { territoryId: b.territory._id })).rejects.toMatchObject({ statusCode: 404 });
    await expect(listNetworkLeads(scope, { salesExecutiveId: b.executive._id })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('never trusts a stale superDistributorId copy on its own', async () => {
    // A retailer whose copied field says "a" but whose Distributor is in "b" stays invisible to a.
    await Account.updateOne({ _id: b.retailer._id }, { superDistributorId: a.sd._id });
    const scope = await getNetworkScope(a.sd);
    expect(ids((await listNetworkRetailers(scope)).retailers)).toEqual([String(a.retailer._id)]);
  });

  it('shows unassigned Distributors to Super_Admin only', async () => {
    const adminScope = await getNetworkScope(admin);
    expect(adminScope.isGlobal).toBe(true);
    await expect(assertInScope(adminScope, 'distributor', unassigned._id)).resolves.toBeTruthy();
    expect(ids(await listNetworkDistributors(adminScope))).toEqual(
      expect.arrayContaining([String(unassigned._id), String(a.distributor._id), String(b.distributor._id)])
    );
  });

  it('lets Super_Admin view one Super Distributor read-only', async () => {
    const scope = await getNetworkScope(admin, { asSuperDistributorId: b.sd._id });
    expect(scope.readOnly).toBe(true);
    expect(ids(await listNetworkDistributors(scope))).toEqual([String(b.distributor._id)]);
    await expect(getNetworkScope(admin, { asSuperDistributorId: a.retailer._id })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('keeps a Distributor inside its own network', async () => {
    const scope = await getNetworkScope(a.distributor);
    await expect(assertInScope(scope, 'merchant', a.retailer._id)).resolves.toBeTruthy();
    await expect(assertInScope(scope, 'merchant', b.retailer._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assertInScope(scope, 'distributor', b.distributor._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assertInScope(scope, 'region', a.region._id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('gives a Sales Executive only the retailers and leads assigned to them', async () => {
    const other = await make('Merchant', { parentId: a.distributor._id, superDistributorId: a.sd._id });
    const scope = await getNetworkScope(a.executive);
    await expect(assertInScope(scope, 'merchant', a.retailer._id)).resolves.toBeTruthy();
    await expect(assertInScope(scope, 'merchant', other._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assertInScope(scope, 'lead', a.lead._id)).resolves.toBeTruthy();
    await expect(assertInScope(scope, 'distributor', a.distributor._id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('re-reads the account: a suspended Super Distributor gets nothing', async () => {
    await Account.updateOne({ _id: a.sd._id }, { status: 'suspended' });
    await expect(getNetworkScope(a.sd)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('refuses roles with no network', async () => {
    await expect(getNetworkScope(a.retailer)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('network read views', () => {
  it('masks retailer and lead contact details', async () => {
    const scope = await getNetworkScope(a.sd);
    const [retailer] = (await listNetworkRetailers(scope)).retailers;
    expect(retailer.businessName).toBe('Shop Kerala');
    expect(retailer.phone).toBe('******3210');
    expect(retailer.email).not.toContain(a.retailer.email.split('@')[0]);
    expect(retailer.ownerName).not.toBe(a.retailer.name);
    const [lead] = (await listNetworkLeads(scope)).leads;
    expect(lead.phone).toBe('******6789');
    expect(lead.email).toBe('as***@shop.in');
    expect(lead.ownerName).toBe('Asha ****');
  });

  it('splits retailers into awaiting-first-campaign and renewals', async () => {
    const scope = await getNetworkScope(a.sd);
    const now = new Date();
    await Subscription.create({
      merchantId: a.retailer._id, ownerType: 'merchant', ownerId: a.retailer._id, planType: 'CORE', status: 'active',
      unlimitedScratches: { isActive: true, validUntil: new Date(now.getTime() + 10 * DAY) },
    });
    let res = await listNetworkRetailers(scope, { now });
    expect(res.counts).toMatchObject({ all: 1, awaiting_first_campaign: 1, renewals: 1, at_risk: 0, expired: 0 });
    expect(res.retailers[0]).toMatchObject({ paying: true, plan: 'CORE', activated: false });

    await Campaign.collection.insertOne({ merchantId: a.retailer._id, status: 'active', name: 'Diwali' });
    res = await listNetworkRetailers(scope, { tab: 'awaiting_first_campaign', now });
    expect(res.retailers).toHaveLength(0);
    expect((await listNetworkRetailers(scope, { tab: 'renewals', now })).retailers).toHaveLength(1);
  });

  it('filters retailers by territory pincode', async () => {
    const scope = await getNetworkScope(a.sd);
    const outside = await make('Merchant', { parentId: a.distributor._id, superDistributorId: a.sd._id, businessInfo: { pincode: '682099' } });
    const res = await listNetworkRetailers(scope, { territoryId: a.territory._id });
    expect(ids(res.retailers)).toEqual([String(a.retailer._id)]);
    expect(outside).toBeTruthy();
  });

  it('gives distributor detail with counts and the lead pipeline', async () => {
    const scope = await getNetworkScope(a.sd);
    const detail = await getNetworkDistributor(scope, a.distributor._id);
    expect(detail.distributor).toMatchObject({ retailerCount: 1, salesExecutiveCount: 1, openLeadCount: 1, territoryCount: 1 });
    expect(detail.leadPipeline.find((s) => s.status === 'New Lead').count).toBe(1);
    expect(detail.salesExecutives[0]).toMatchObject({ retailerCount: 1, leadCount: 1 });
    expect(detail.recentRetailers).toHaveLength(1);
  });
});
