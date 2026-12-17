/**
 * Regions and territories: overlaps are rejected, claims follow status, and a failed
 * change never leaves half its claims behind (standalone server, no transaction).
 */
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import Territory from '@/models/territoryModel';
import AreaClaim from '@/models/areaClaimModel';
import {
  createRegion,
  updateRegion,
  expandRegion,
  setRegionStatus,
  assignRegionToSuperDistributor,
  createTerritory,
  updateTerritory,
  setTerritoryStatus,
  findOwnerOfPincode,
  findOwnerOfCity,
} from '@/lib/services/network/territoryService';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init(), Account.init()]);
});

let seq = 0;
const makeAccount = (role, extra = {}) =>
  Account.create({ email: `${role.toLowerCase()}${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

describe('regions', () => {
  it('normalises states and rejects names that are not Indian states', async () => {
    const region = await createRegion({ name: 'South', code: 'south-1', states: ['karnataka', 'Tamil  Nadu', 'Karnataka'] });
    expect(region.code).toBe('SOUTH-1');
    expect(region.states).toEqual(['Karnataka', 'Tamil Nadu']);
    await expect(createRegion({ name: 'X', code: 'X1', states: ['Maharastra'] })).rejects.toThrow(/not an Indian state/);
  });

  it('rejects a state already held by another active region, naming the holder', async () => {
    await createRegion({ name: 'South', code: 'S1', states: ['Karnataka'] });
    await expect(createRegion({ name: 'Deccan', code: 'D1', states: ['Telangana', 'Karnataka'] })).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('region "South"'),
    });
    // Nothing from the failed region was left behind.
    expect(await AreaClaim.countDocuments({ value: 'telangana' })).toBe(0);
    expect(await Region.countDocuments()).toBe(1);
  });

  it('rejects a district inside a state another region holds, and the reverse', async () => {
    await createRegion({ name: 'South', code: 'S1', states: ['Karnataka'] });
    await expect(
      createRegion({ name: 'Mysuru belt', code: 'M1', districts: [{ state: 'Karnataka', name: 'Mysuru' }] })
    ).rejects.toThrow(/overlaps/);

    await createRegion({ name: 'Pune belt', code: 'P1', districts: [{ state: 'Maharashtra', name: 'Pune' }] });
    await expect(createRegion({ name: 'West', code: 'W1', states: ['Maharashtra'] })).rejects.toThrow(/overlaps/);
  });

  it('frees its area when deactivated and takes it back when reactivated', async () => {
    const south = await createRegion({ name: 'South', code: 'S1', states: ['Kerala'] });
    await setRegionStatus(south._id, 'inactive');
    const other = await createRegion({ name: 'Coast', code: 'C1', states: ['Kerala'] });
    await expect(setRegionStatus(south._id, 'active')).rejects.toThrow(/already belongs/);
    await setRegionStatus(other._id, 'inactive');
    await setRegionStatus(south._id, 'active');
    expect(await AreaClaim.countDocuments({ kind: 'region_state', value: 'kerala', ownerId: south._id })).toBe(1);
  });

  it('can be expanded, and keeps its old area if the expansion overlaps', async () => {
    const south = await createRegion({ name: 'South', code: 'S1', states: ['Kerala'] });
    await createRegion({ name: 'East', code: 'E1', states: ['Odisha'] });
    await expandRegion(south._id, { states: ['Goa'] });
    expect((await Region.findById(south._id)).states).toEqual(['Kerala', 'Goa']);
    await expect(expandRegion(south._id, { states: ['Odisha'] })).rejects.toThrow(/already belongs/);
    const claims = await AreaClaim.find({ ownerId: south._id }).lean();
    expect(claims.map((c) => c.value).sort()).toEqual(['goa', 'kerala']);
  });

  it('is held by one Super Distributor at a time, one region each', async () => {
    const sd = await makeAccount('Super_Distributor');
    const sd2 = await makeAccount('Super_Distributor');
    const a = await createRegion({ name: 'A', code: 'A1', states: ['Goa'] });
    const b = await createRegion({ name: 'B', code: 'B1', states: ['Kerala'] });
    await assignRegionToSuperDistributor(a._id, sd._id);
    expect((await Account.findById(sd._id)).profile.regionId).toEqual(a._id);
    await expect(assignRegionToSuperDistributor(a._id, sd2._id)).rejects.toThrow(/already has a Super Distributor/);
    await expect(assignRegionToSuperDistributor(b._id, sd._id)).rejects.toThrow(/already has the region/);
    await assignRegionToSuperDistributor(a._id, null);
    expect((await Account.findById(sd._id)).profile.regionId).toBeNull();
  });
});

describe('territories', () => {
  let region;
  let sd;
  beforeEach(async () => {
    sd = await makeAccount('Super_Distributor');
    region = await createRegion({ name: 'South', code: 'S1', states: ['Karnataka', 'Kerala'] });
    await assignRegionToSuperDistributor(region._id, sd._id);
  });

  it('rejects overlapping pincodes and cities', async () => {
    await createTerritory({ regionId: region._id, name: 'Blr North', pincodes: ['560001'], cities: [{ state: 'Karnataka', name: 'Mysuru' }] });
    await expect(createTerritory({ regionId: region._id, name: 'Blr Central', pincodes: ['560002', '560001'] })).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('560001'),
    });
    await expect(
      createTerritory({ regionId: region._id, name: 'Mysuru', cities: [{ state: 'karnataka', name: 'MYSURU' }] })
    ).rejects.toThrow(/already belongs to territory "Blr North"/);
    // The failed territory left nothing behind.
    expect(await AreaClaim.countDocuments({ value: '560002' })).toBe(0);
    expect(await Territory.countDocuments()).toBe(1);
  });

  it('allows the same city name in different states', async () => {
    await createTerritory({ regionId: region._id, name: 'A', cities: [{ state: 'Karnataka', name: 'Rampur' }] });
    await expect(
      createTerritory({ regionId: region._id, name: 'B', cities: [{ state: 'Kerala', name: 'Rampur' }] })
    ).resolves.toBeTruthy();
  });

  it('keeps cities inside the region, and checks pincodes', async () => {
    await expect(
      createTerritory({ regionId: region._id, name: 'Out', cities: [{ state: 'Goa', name: 'Panaji' }] })
    ).rejects.toThrow(/outside the region/);
    await expect(createTerritory({ regionId: region._id, name: 'Bad', pincodes: ['12345'] })).rejects.toThrow(/6-digit/);
    await expect(createTerritory({ regionId: region._id, name: 'Empty' })).rejects.toThrow(/at least one city or pincode/);
  });

  it('only goes to a Distributor in the region’s network', async () => {
    const inside = await makeAccount('Distributor', { parentId: sd._id, superDistributorId: sd._id });
    const outside = await makeAccount('Distributor');
    const t = await createTerritory({ regionId: region._id, name: 'T', pincodes: ['560010'], distributorId: inside._id });
    expect(String(t.distributorId)).toBe(String(inside._id));
    await expect(updateTerritory(t._id, { distributorId: outside._id })).rejects.toThrow(/not in this region's network/);
  });

  it('frees its pincodes when deactivated', async () => {
    const t = await createTerritory({ regionId: region._id, name: 'T', pincodes: ['560020'] });
    await setTerritoryStatus(t._id, 'inactive');
    await expect(createTerritory({ regionId: region._id, name: 'T2', pincodes: ['560020'] })).resolves.toBeTruthy();
  });

  it('changing pincodes keeps the old ones if the new set overlaps', async () => {
    const a = await createTerritory({ regionId: region._id, name: 'A', pincodes: ['560030'] });
    await createTerritory({ regionId: region._id, name: 'B', pincodes: ['560031'] });
    await expect(updateTerritory(a._id, { pincodes: ['560031'] })).rejects.toThrow(/already belongs/);
    expect((await AreaClaim.find({ ownerId: a._id }).lean()).map((c) => c.value)).toEqual(['560030']);
  });

  it('blocks shrinking a region below a territory inside it', async () => {
    await createTerritory({ regionId: region._id, name: 'Kochi', cities: [{ state: 'Kerala', name: 'Kochi' }] });
    await expect(updateRegion(region._id, { states: ['Karnataka'] })).rejects.toThrow(/outside this region/);
  });

  it('deactivating the region deactivates its territories and releases the Super Distributor', async () => {
    const t = await createTerritory({ regionId: region._id, name: 'T', pincodes: ['560040'] });
    await setRegionStatus(region._id, 'inactive');
    expect((await Territory.findById(t._id)).status).toBe('inactive');
    expect(await AreaClaim.countDocuments()).toBe(0);
    expect((await Region.findById(region._id)).superDistributorId).toBeNull();
    expect((await Account.findById(sd._id)).profile.regionId).toBeNull();
  });

  it('finds who holds a pincode or city', async () => {
    await createTerritory({ regionId: region._id, name: 'Blr', pincodes: ['560050'], cities: [{ state: 'Karnataka', name: 'Hubli' }] });
    const byPin = await findOwnerOfPincode('560050');
    expect(byPin.territory.name).toBe('Blr');
    expect(byPin.region.code).toBe('S1');
    expect((await findOwnerOfCity('karnataka', 'hubli')).territory.name).toBe('Blr');
    expect(await findOwnerOfPincode('999999')).toBeNull();
  });
});
