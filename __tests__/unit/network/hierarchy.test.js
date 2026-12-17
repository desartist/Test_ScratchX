/**
 * The hierarchy service keeps superDistributorId in step down the whole subtree, and the
 * backfill brings old data in line (and is safe to run twice).
 */
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Territory from '@/models/territoryModel';
import Region from '@/models/regionModel';
import AreaClaim from '@/models/areaClaimModel';
import {
  childNetworkFields,
  setDistributorSuperDistributor,
  assignDistributorsToSuperDistributor,
  transferRetailer,
  transferSalesExecutive,
  listSuperDistributorDistributors,
} from '@/lib/services/network/hierarchyService';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { backfillNetworkHierarchy } from '@/lib/services/network/backfillHierarchy';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init()]);
});

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `h${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

async function network() {
  const sd = await make('Super_Distributor');
  const distributor = await make('Distributor');
  const retailer = await make('Merchant', { parentId: distributor._id });
  const executive = await make('Sales_Executive', { parentId: distributor._id });
  return { sd, distributor, retailer, executive };
}

const fresh = (doc) => Account.findById(doc._id).lean();

describe('hierarchyService', () => {
  it('puts a distributor and everything under it in a Super Distributor network', async () => {
    const { sd, distributor, retailer, executive } = await network();
    const result = await setDistributorSuperDistributor(distributor._id, sd._id);
    expect(result.childrenUpdated).toBe(2);
    expect((await fresh(distributor)).parentId).toEqual(sd._id);
    expect((await fresh(distributor)).superDistributorId).toEqual(sd._id);
    expect((await fresh(retailer)).superDistributorId).toEqual(sd._id);
    expect((await fresh(executive)).superDistributorId).toEqual(sd._id);
    // Retailers keep their Distributor as parent.
    expect((await fresh(retailer)).parentId).toEqual(distributor._id);

    await setDistributorSuperDistributor(distributor._id, null);
    expect((await fresh(distributor)).parentId).toBeNull();
    expect((await fresh(retailer)).superDistributorId).toBeNull();
  });

  it('refuses a Super Distributor that is not active, or the wrong role', async () => {
    const { distributor } = await network();
    const suspended = await make('Super_Distributor', { status: 'suspended' });
    await expect(setDistributorSuperDistributor(distributor._id, suspended._id)).rejects.toThrow(/not active/);
    const merchant = await make('Merchant');
    await expect(setDistributorSuperDistributor(distributor._id, merchant._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assignDistributorsToSuperDistributor(suspended._id, [])).rejects.toThrow(/at least one/);
  });

  it('unassigns territories in a region that is not the new Super Distributor’s', async () => {
    const { sd, distributor } = await network();
    await setDistributorSuperDistributor(distributor._id, sd._id);
    const region = await createRegion({ name: 'South', code: 'S1', states: ['Kerala'] });
    await assignRegionToSuperDistributor(region._id, sd._id);
    const territory = await createTerritory({ regionId: region._id, name: 'Kochi', pincodes: ['682001'], distributorId: distributor._id });

    const other = await make('Super_Distributor');
    const result = await setDistributorSuperDistributor(distributor._id, other._id);
    expect(result.territoriesReleased).toBe(1);
    expect((await Territory.findById(territory._id)).distributorId).toBeNull();
  });

  it('gives new children the Distributor’s Super Distributor', async () => {
    const { sd, distributor } = await network();
    expect(await childNetworkFields(distributor._id)).toEqual({ superDistributorId: null });
    await setDistributorSuperDistributor(distributor._id, sd._id);
    expect(await childNetworkFields(distributor._id)).toEqual({ superDistributorId: sd._id });
    expect(await childNetworkFields(null)).toEqual({ superDistributorId: null });
    expect(await childNetworkFields(sd._id)).toEqual({ superDistributorId: null });
  });

  it('transfers a retailer and clears its Sales Executive owner', async () => {
    const { sd, distributor, retailer, executive } = await network();
    await Account.updateOne({ _id: retailer._id }, { assignedSalesExecutiveId: executive._id });
    const to = await make('Distributor', { parentId: sd._id, superDistributorId: sd._id });
    await transferRetailer(retailer._id, to._id);
    const moved = await fresh(retailer);
    expect(moved.parentId).toEqual(to._id);
    expect(moved.superDistributorId).toEqual(sd._id);
    expect(moved.assignedSalesExecutiveId).toBeNull();
    await expect(transferRetailer(retailer._id, to._id)).rejects.toThrow(/already with this distributor/);
    expect(distributor).toBeTruthy();
  });

  it('transfers a Sales Executive; their retailers and leads stay behind, unassigned', async () => {
    const { distributor, retailer, executive } = await network();
    await Account.updateOne({ _id: retailer._id }, { assignedSalesExecutiveId: executive._id });
    const lead = await Lead.create({ distributorId: distributor._id, assignedTo: executive._id, createdBy: distributor._id, businessName: 'Shop', ownerName: 'A', phone: '9000000000' });
    const to = await make('Distributor');
    const result = await transferSalesExecutive(executive._id, to._id);
    expect(result).toMatchObject({ retailersUnassigned: 1, leadsUnassigned: 1 });
    expect((await fresh(executive)).parentId).toEqual(to._id);
    expect((await Lead.findById(lead._id)).assignedTo).toBeNull();
  });

  it('lists a Super Distributor’s distributors with counts', async () => {
    const { sd, distributor } = await network();
    await setDistributorSuperDistributor(distributor._id, sd._id);
    const [row] = await listSuperDistributorDistributors(sd._id);
    expect(row).toMatchObject({ retailerCount: 1, salesExecutiveCount: 1 });
  });
});

describe('backfillNetworkHierarchy', () => {
  it('clears admin parents, syncs the subtree, and changes nothing on a second run', async () => {
    const admin = await make('Super_Admin');
    const sd = await make('Super_Distributor');
    const legacy = await make('Distributor', { parentId: admin._id });
    const mapped = await make('Distributor', { parentId: sd._id });
    const retailer = await make('Merchant', { parentId: mapped._id });
    const staleOwner = await make('Sales_Executive', { parentId: legacy._id });
    const owned = await make('Merchant', { parentId: mapped._id, assignedSalesExecutiveId: staleOwner._id });
    // An old document without the new fields at all.
    await Account.collection.updateOne({ _id: retailer._id }, { $unset: { superDistributorId: '', assignedSalesExecutiveId: '' } });

    const first = await backfillNetworkHierarchy();
    expect(first.distributorParentsCleared).toBe(1);
    expect((await fresh(legacy)).parentId).toBeNull();
    expect((await fresh(mapped)).superDistributorId).toEqual(sd._id);
    expect((await fresh(retailer)).superDistributorId).toEqual(sd._id);
    expect((await fresh(retailer)).assignedSalesExecutiveId).toBeNull();
    expect((await fresh(owned)).assignedSalesExecutiveId).toBeNull(); // owner is under another Distributor

    const second = await backfillNetworkHierarchy();
    expect(Object.values(second).every((n) => n === 0)).toBe(true);
  });
});
