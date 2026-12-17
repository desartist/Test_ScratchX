/**
 * Territory tools (P1 step 10): the map, the coverage report (gaps first, matched by pincode or
 * city, another network's distributor never named) and the warning when a lead is saved with a
 * pincode in another distributor's territory (saved either way).
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import AreaClaim from '@/models/areaClaimModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { territoryConflict } from '@/lib/services/network/territoryTools';
import { GET as mapGET } from '@/app/api/super-distributor/territory-map/route';
import { GET as coverageGET } from '@/app/api/super-distributor/coverage/route';
import { POST as leadPOST } from '@/app/api/distributor/leads/route';
import { PATCH as leadPATCH } from '@/app/api/distributor/leads/[id]/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `w${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) => new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let sd;
let asha;
let ravi;
let other;
beforeAll(async () => {
  await AreaClaim.init();
});
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  asha = await make('Distributor', { profile: { companyName: 'Asha Distributors' } });
  ravi = await make('Distributor', { profile: { companyName: 'Ravi Traders' } });
  await setDistributorSuperDistributor(asha._id, sd._id);
  await setDistributorSuperDistributor(ravi._id, sd._id);
  const region = await createRegion({ name: 'Kerala', code: `KL${seq}`, states: ['Kerala'] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  await createTerritory({ regionId: region._id, name: 'Kochi city', cities: [{ state: 'Kerala', name: 'Kochi' }], distributorId: asha._id });
  await createTerritory({ regionId: region._id, name: 'Kozhikode pins', pincodes: ['673001', '673002'], distributorId: ravi._id });
  // Another network's territory elsewhere.
  const otherSd = await make('Super_Distributor');
  other = await make('Distributor', { profile: { companyName: 'SECRET-OTHER-CO' } });
  await setDistributorSuperDistributor(other._id, otherSd._id);
  const otherRegion = await createRegion({ name: 'TN', code: `TN${seq}`, states: ['Tamil Nadu'] });
  await assignRegionToSuperDistributor(otherRegion._id, otherSd._id);
  await createTerritory({ regionId: otherRegion._id, name: 'Chennai pins', pincodes: ['600001'], distributorId: other._id });
});

it('the conflict check: only another distributor’s territory counts', async () => {
  expect(await territoryConflict({ pincode: '673001', distributorId: ravi._id })).toBeNull(); // own
  expect(await territoryConflict({ pincode: '682001', distributorId: asha._id })).toBeNull(); // no pincode territory
  expect(await territoryConflict({ pincode: 'abc', distributorId: asha._id })).toBeNull();
  expect(await territoryConflict({ pincode: '673001', distributorId: asha._id })).toMatchObject({ territoryName: 'Kozhikode pins', sameNetwork: true });
  expect(await territoryConflict({ pincode: '600001', distributorId: asha._id })).toMatchObject({ sameNetwork: false });
});

it('a lead saved in another distributor’s territory is saved, with a warning', async () => {
  signInAs(asha);
  const created = await json(await leadPOST(req('POST', '/x', { businessName: 'Calicut Mart', ownerName: 'O', phone: '9000000001', pincode: '673002' })));
  expect(created.status).toBe(201);
  expect(created.territoryWarning).toMatchObject({ pincode: '673002', territory: 'Kozhikode pins' });
  expect(created.territoryWarning.message).not.toContain('Ravi');
  const fine = await json(await leadPATCH(req('PATCH', '/x', { pincode: '682011' }), { params: Promise.resolve({ id: created.lead._id }) }));
  expect(fine.territoryWarning).toBeUndefined();
  const bad = await json(await leadPATCH(req('PATCH', '/x', { pincode: '600001' }), { params: Promise.resolve({ id: created.lead._id }) }));
  expect(bad.status).toBe(200);
  expect(bad.territoryWarning.territory).toBe('Chennai pins');
  expect(JSON.stringify(bad)).not.toContain('SECRET-OTHER-CO');
});

it('the coverage report and the map', async () => {
  await make('Merchant', { parentId: asha._id, superDistributorId: sd._id, businessInfo: { businessName: 'A', city: 'Kochi', state: 'kerala', pincode: '682001' } });
  await make('Merchant', { parentId: asha._id, superDistributorId: sd._id, businessInfo: { businessName: 'B', city: 'Kozhikode', state: 'Kerala', pincode: '673001' } }); // Ravi's territory
  await make('Merchant', { parentId: asha._id, superDistributorId: sd._id, businessInfo: { businessName: 'C', city: 'Thrissur', state: 'Kerala', pincode: '680001' } }); // gap
  await make('Merchant', { parentId: asha._id, superDistributorId: sd._id }); // no pincode
  await Lead.create({ distributorId: ravi._id, createdBy: ravi._id, businessName: 'L', ownerName: 'O', phone: '1', pincode: '600001', status: 'Contacted' }); // other network's territory

  signInAs(sd);
  const cov = (await json(await coverageGET(req('GET', '/x')))).data;
  expect(cov.summary).toMatchObject({ pincodes: 4, covered: 3, gaps: 1, retailersInGaps: 1, withoutPincode: 1, inAnotherDistributorsTerritory: 2 });
  expect(cov.rows[0]).toMatchObject({ pincode: '680001', coveredBy: null }); // gaps first
  const by = Object.fromEntries(cov.rows.map((r) => [r.pincode, r]));
  expect(by['682001'].coveredBy).toMatchObject({ territory: 'Kochi city', by: 'city', distributor: 'Asha Distributors' });
  expect(by['673001']).toMatchObject({ outsideOwner: 1, coveredBy: { distributor: 'Ravi Traders', by: 'pincode' } });
  expect(by['600001'].coveredBy.distributor).toBe('another network');
  expect(JSON.stringify(cov)).not.toContain('SECRET-OTHER-CO');

  const csv = await (await coverageGET(req('GET', '/x?format=csv'))).text();
  expect(csv.split('\n')[0]).toContain('Pincode,City,Retailers,Leads,Covered');
  expect(csv).toContain('680001,Thrissur,1,0,no');

  const map = (await json(await mapGET(req('GET', '/x')))).data;
  expect(map.regions[0].states[0]).toMatchObject({ state: 'Kerala', wholeState: true });
  expect(map.regions[0].states[0].cities[0]).toMatchObject({ name: 'Kochi', territory: 'Kochi city', distributor: 'Asha Distributors', retailers: 1 });
  expect(map.pincodeTerritories[0]).toMatchObject({ territory: 'Kozhikode pins', distributor: 'Ravi Traders' });
  expect(map.pincodeTerritories[0].pincodes.find((p) => p.pincode === '673001').retailers).toBe(1);

  signInAs(asha);
  expect((await coverageGET(req('GET', '/x'))).status).toBe(403);
});
