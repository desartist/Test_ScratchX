/**
 * Super Distributor read routes: 401 / 403 / happy path, Super_Admin's read-only view,
 * and that a Super Distributor can't reach another network through the query string.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Region from '@/models/regionModel';
import AreaClaim from '@/models/areaClaimModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { GET as distributorsGET } from '@/app/api/super-distributor/network/distributors/route';
import { GET as distributorGET } from '@/app/api/super-distributor/network/distributors/[id]/route';
import { GET as executivesGET } from '@/app/api/super-distributor/network/sales-executives/route';
import { GET as retailersGET } from '@/app/api/super-distributor/network/retailers/route';
import { GET as leadsGET } from '@/app/api/super-distributor/network/leads/route';
import { GET as regionGET } from '@/app/api/super-distributor/region/route';
import { GET as territoriesGET } from '@/app/api/super-distributor/territories/route';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init()]);
});

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `r${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (account) => requireAuth.mockResolvedValue({ account: account.toObject(), error: null });
const params = (value) => ({ params: Promise.resolve(value) });
const get = (url) => new Request(`http://localhost${url}`);
const json = async (res) => ({ status: res.status, ...(await res.json()) });

async function network(state, pin) {
  const sd = await make('Super_Distributor');
  const distributor = await make('Distributor');
  await setDistributorSuperDistributor(distributor._id, sd._id);
  const retailer = await make('Merchant', { parentId: distributor._id, superDistributorId: sd._id, phone: '9000012345' });
  await Lead.create({ distributorId: distributor._id, createdBy: distributor._id, businessName: `Lead ${state}`, ownerName: 'Ravi', phone: '9000098765' });
  const region = await createRegion({ name: state, code: state.toUpperCase().slice(0, 4), states: [state] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  await createTerritory({ regionId: region._id, name: `${state} T`, pincodes: [pin], distributorId: distributor._id });
  return { sd, distributor, retailer };
}

const routes = [
  ['distributors', () => distributorsGET(get('/x'))],
  ['sales executives', () => executivesGET(get('/x'))],
  ['retailers', () => retailersGET(get('/x'))],
  ['leads', () => leadsGET(get('/x'))],
  ['region', () => regionGET(get('/x'))],
  ['territories', () => territoriesGET(get('/x'))],
];

let a;
let b;
beforeEach(async () => {
  requireAuth.mockReset();
  a = await network('Kerala', '682001');
  b = await network('Goa', '403001');
});

describe('access', () => {
  it.each(routes)('%s: 401 signed out', async (_name, call) => {
    requireAuth.mockResolvedValue({ account: null, error: Response.json({ success: false }, { status: 401 }) });
    expect((await call()).status).toBe(401);
  });

  it.each(routes)('%s: 403 for a Distributor or retailer', async (_name, call) => {
    signInAs(a.distributor);
    expect((await call()).status).toBe(403);
    signInAs(a.retailer);
    expect((await call()).status).toBe(403);
  });

  it.each(routes)('%s: 200 for the Super Distributor', async (_name, call) => {
    signInAs(a.sd);
    const res = await json(await call());
    expect(res.status).toBe(200);
    expect(res.success).toBe(true);
  });

  it('403s a Super Distributor who has been suspended since signing in', async () => {
    signInAs(a.sd); // the session copy still says active
    await Account.updateOne({ _id: a.sd._id }, { status: 'suspended' });
    expect((await distributorsGET(get('/x'))).status).toBe(403);
  });
});

describe('scope through the API', () => {
  it('returns only the caller’s network, masked', async () => {
    signInAs(a.sd);
    const distributors = await json(await distributorsGET(get('/x')));
    expect(distributors.data.map((d) => d._id)).toEqual([String(a.distributor._id)]);
    const retailers = await json(await retailersGET(get('/x')));
    expect(retailers.data.retailers).toHaveLength(1);
    expect(retailers.data.retailers[0].phone).toBe('******2345');
    const region = await json(await regionGET(get('/x')));
    expect(region.data.region.name).toBe('Kerala');
  });

  it('404s another network’s distributor, and ignores ?superDistributorId= from a Super Distributor', async () => {
    signInAs(a.sd);
    expect((await distributorGET(get('/x'), params({ id: String(b.distributor._id) }))).status).toBe(404);
    expect((await retailersGET(get(`/x?distributorId=${b.distributor._id}`))).status).toBe(404);
    const sneaky = await json(await distributorsGET(get(`/x?superDistributorId=${b.sd._id}`)));
    expect(sneaky.data.map((d) => d._id)).toEqual([String(a.distributor._id)]);
  });

  it('rejects a bad tab', async () => {
    signInAs(a.sd);
    expect((await retailersGET(get('/x?tab=everything'))).status).toBe(400);
  });
});

describe('Super_Admin read-only view', () => {
  it('needs a Super Distributor to view, then shows exactly that network', async () => {
    signInAs(await make('Super_Admin'));
    expect((await distributorsGET(get('/x'))).status).toBe(400);
    const res = await json(await distributorsGET(get(`/x?superDistributorId=${b.sd._id}`)));
    expect(res.data.map((d) => d._id)).toEqual([String(b.distributor._id)]);
    const detail = await json(
      await distributorGET(get(`/x?superDistributorId=${b.sd._id}`), params({ id: String(b.distributor._id) }))
    );
    expect(detail.status).toBe(200);
    expect((await distributorsGET(get(`/x?superDistributorId=${a.retailer._id}`))).status).toBe(404);
  });
});
