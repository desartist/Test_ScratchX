/**
 * Security review of the Super Distributor surface (docs/super-distributor.md, step 7):
 *  1. Nothing a Super Distributor can read contains another network's data, shopper
 *     personal data, unmasked retailer/lead contacts, or commission / profit figures.
 *  2. Nothing final is possible: every write they must not do is refused.
 *  3. Every Super Distributor write route leaves an audit record.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
// Payment routes need Razorpay to load; the refusal happens before it is ever called.
const mockOrdersCreate = jest.fn();
jest.mock('@/lib/razorpay', () => ({ __esModule: true, default: { orders: { create: (...a) => mockOrdersCreate(...a) } } }));
// Auth stand-in that still honours permission checks (requireAuth('campaign:create') etc.).
jest.mock('@/lib/auth', () => {
  const { PERMISSIONS } = jest.requireActual('@/lib/permissions');
  const state = { account: null };
  return {
    __state: state,
    getLoginToken: jest.fn(async () => (state.account ? { ...state.account, permissions: PERMISSIONS[state.account.role] || [] } : null)),
    requireAuth: jest.fn(async (permission) => {
      if (!state.account) return { account: null, error: Response.json({ success: false }, { status: 401 }) };
      const perms = PERMISSIONS[state.account.role] || [];
      if (permission && !perms.includes('*') && !perms.includes(permission)) {
        return { account: null, error: Response.json({ success: false, error: 'Forbidden' }, { status: 403 }) };
      }
      return { account: { ...state.account, permissions: perms }, error: null };
    }),
  };
});

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { __state as authState } from '@/lib/auth';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Subscription from '@/models/subscriptionModel';
import Payment from '@/models/paymentModel';
import Region from '@/models/regionModel';
import AreaClaim from '@/models/areaClaimModel';
import ApprovalRequest from '@/models/approvalRequestModel';
import BusinessTarget from '@/models/businessTargetModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { createRegion, createTerritory, assignRegionToSuperDistributor } from '@/lib/services/network/territoryService';
import { invalidateNetworkMetrics, monthKeyOf } from '@/lib/services/network/metrics';

beforeAll(async () => {
  await Promise.all([Region.init(), AreaClaim.init(), ApprovalRequest.init(), BusinessTarget.init()]);
});

const signInAs = (account) => {
  authState.account = account ? account.toObject() : null;
};
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (value) => ({ params: Promise.resolve(value) });

// Distinctive strings: if any of them shows up in a response, something leaked.
const OTHER_NETWORK = ['BETA-DIST-CO', 'beta-dist@leak.test', 'BETA-SHOP', 'beta-shop@leak.test', 'BETA-LEAD', 'Goa'];
const SHOPPER = ['SHOPPER-SECRET-NAME', '9111122223', 'shopper@leak.test'];
const UNMASKED = ['9876543210', 'alpha-shop@leak.test', '9123456789', 'lead-owner@leak.test', 'Asha Kapoor'];
const MONEY_INTERNAL = ['777777', 'commission', 'profit', 'margin', 'expense', 'costPrice', 'totalEarning', 'payout'];

async function network({ tag, sdEmail, state, pin, retailer, lead }) {
  const sd = await Account.create({ email: sdEmail, name: `${tag} SD`, role: 'Super_Distributor', status: 'active' });
  const distributor = await Account.create({ email: `${tag.toLowerCase()}-dist@leak.test`, name: `${tag} Dist`, role: 'Distributor', status: 'active', profile: { companyName: `${tag}-DIST-CO`, commissionRate: 12 } });
  await setDistributorSuperDistributor(distributor._id, sd._id);
  const shop = await Account.create({
    email: retailer.email, name: retailer.owner, role: 'Merchant', status: 'active', phone: retailer.phone,
    parentId: distributor._id, superDistributorId: sd._id, profile: { storeName: retailer.name },
  });
  await Lead.create({ distributorId: distributor._id, createdBy: distributor._id, businessName: lead.name, ownerName: lead.owner, phone: lead.phone, email: lead.email });
  const subId = new mongoose.Types.ObjectId();
  const now = new Date();
  await Subscription.collection.insertOne({ _id: subId, merchantId: shop._id, ownerType: 'merchant', ownerId: shop._id, planType: 'CORE', status: 'active', purchaseDate: now, createdAt: now, unlimitedScratches: { validUntil: new Date(now.getTime() + 200 * 864e5) } });
  await Payment.collection.insertOne({ merchantId: shop._id, subscriptionId: subId, amount: 2099, totalAmount: 2477, status: 'success', createdAt: now, updatedAt: now });
  // Internal money that must never reach a Super Distributor.
  await mongoose.connection.collection('commissions').insertOne({ distributorId: distributor._id, merchantId: shop._id, commissionAmount: 777777, totalEarning: 777777, status: 'pending' });
  // A shopper who took part in this retailer's campaign.
  await mongoose.connection.collection('customerparticipations').insertOne({
    merchant_id: shop._id, campaign_id: new mongoose.Types.ObjectId(), store_id: new mongoose.Types.ObjectId(),
    customer_name: 'SHOPPER-SECRET-NAME', customer_phone: '9111122223', customer_email: 'shopper@leak.test',
  });
  const region = await createRegion({ name: `${tag} Region`, code: `${tag}-R`, states: [state] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  await createTerritory({ regionId: region._id, name: `${tag} Territory`, pincodes: [pin], distributorId: distributor._id });
  return { sd, distributor, shop };
}

let alpha;
let beta;
beforeEach(async () => {
  invalidateNetworkMetrics();
  alpha = await network({
    tag: 'ALPHA', sdEmail: 'alpha-sd@leak.test', state: 'Kerala', pin: '682001',
    retailer: { name: 'ALPHA-SHOP', owner: 'Ravi Menon', phone: '9876543210', email: 'alpha-shop@leak.test' },
    lead: { name: 'ALPHA-LEAD', owner: 'Asha Kapoor', phone: '9123456789', email: 'lead-owner@leak.test' },
  });
  beta = await network({
    tag: 'BETA', sdEmail: 'beta-sd@leak.test', state: 'Goa', pin: '403001',
    retailer: { name: 'BETA-SHOP', owner: 'Beta Owner', phone: '9000000001', email: 'beta-shop@leak.test' },
    lead: { name: 'BETA-LEAD', owner: 'Beta Lead', phone: '9000000002', email: 'beta-lead@leak.test' },
  });
});

afterEach(() => {
  authState.account = null;
});

// ─── 1. What a Super Distributor can read ────────────────────────────────────

const route = (p) => require(`@/app/api/${p}/route`);
const month = monthKeyOf();
const READS = [
  ['network/distributors', () => route('super-distributor/network/distributors').GET(req('GET', '/x'))],
  ['network/distributors/[id]', () => route('super-distributor/network/distributors/[id]').GET(req('GET', '/x'), params({ id: String(alpha.distributor._id) }))],
  ['network/sales-executives', () => route('super-distributor/network/sales-executives').GET(req('GET', '/x'))],
  ['network/retailers', () => route('super-distributor/network/retailers').GET(req('GET', '/x'))],
  ['network/leads', () => route('super-distributor/network/leads').GET(req('GET', '/x'))],
  ['region', () => route('super-distributor/region').GET(req('GET', '/x'))],
  ['territories', () => route('super-distributor/territories').GET(req('GET', '/x'))],
  ['dashboard', () => route('super-distributor/dashboard').GET(req('GET', '/x'))],
  ['revenue', () => route('super-distributor/revenue').GET(req('GET', '/x'))],
  ['scorecard', () => route('super-distributor/scorecard').GET(req('GET', `/x?month=${month}`))],
  ['targets', () => route('super-distributor/targets').GET(req('GET', `/x?month=${month}`))],
  ['approvals', () => route('approvals').GET(req('GET', '/x?box=network'))],
  ['approval types', () => route('approvals/types').GET()],
  ['approval counts', () => route('approvals/counts').GET()],
  // P1: the campaign monitor (counts only) and their own override earnings. With
  // sdCanSeeSubordinateEarnings off (the default) a distributor's commission never shows.
  ['campaigns', () => route('super-distributor/campaigns').GET(req('GET', '/x?tab=active'))],
  ['earnings', () => route('super-distributor/earnings').GET(req('GET', `/x?month=${month}`))],
  ['territory map', () => route('super-distributor/territory-map').GET(req('GET', '/x'))],
  ['coverage', () => route('super-distributor/coverage').GET(req('GET', '/x'))],
  ['compliance flags', () => route('super-distributor/compliance-flags').GET(req('GET', '/x?status=all'))],
  ...['distributors', 'retailers', 'leads', 'revenue', 'scorecard'].map((type) => [
    `reports/${type}`,
    () => route('super-distributor/reports/[type]').GET(req('GET', '/x'), params({ type })),
  ]),
];

describe('a Super Distributor reads', () => {
  it.each(READS)('%s: only their network, masked, no shopper data, no internal money', async (_name, call) => {
    signInAs(alpha.sd);
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.text();
    for (const leak of [...OTHER_NETWORK, ...SHOPPER, ...UNMASKED]) expect(body).not.toContain(leak);
    // The approval type a Super Distributor may raise to correct their own commission is
    // named after it (P1 step 7); that name is not money data.
    const lower = body.toLowerCase().replace(/commission_adjustment|correct a commission line/g, '');
    for (const word of MONEY_INTERNAL) expect(lower).not.toContain(word.toLowerCase());
  });

  it('the network screens do show their own network', async () => {
    signInAs(alpha.sd);
    const body = await (await READS[3][1]()).text();
    expect(body).toContain('ALPHA-SHOP');
    expect(body).toContain('******3210');
  });

  it('another network’s records answer 404, never their data', async () => {
    signInAs(alpha.sd);
    const res = await route('super-distributor/network/distributors/[id]').GET(req('GET', '/x'), params({ id: String(beta.distributor._id) }));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('BETA');
  });

  it('existing retailer and admin data routes give them nothing', async () => {
    signInAs(alpha.sd);
    // Shopper lists are scoped to the signed-in retailer, so a Super Distributor gets none.
    const customers = await (await route('customers').GET(req('GET', '/api/customers'))).text();
    for (const leak of SHOPPER) expect(customers).not.toContain(leak);
    for (const p of ['admin/customers', 'admin/payments', 'admin/distributors', 'admin/network', 'admin/redemptions']) {
      const { GET } = route(p);
      expect([401, 403]).toContain((await GET(req('GET', `/api/${p}`))).status);
    }
    for (const p of ['distributor/commissions', 'distributor/merchants', 'distributor/dashboard', 'distributor/payments']) {
      const { GET } = route(p);
      expect([401, 403]).toContain((await GET(req('GET', `/api/${p}`))).status);
    }
  });
});

// ─── 2. Nothing final ────────────────────────────────────────────────────────

const id = () => String(new mongoose.Types.ObjectId());
const WRITES = [
  // ScratchX's own decisions
  ['create a Super Distributor', () => route('admin/super-distributors').POST(req('POST', '/x', { name: 'x', email: 'x@x.test', password: 'Str0ng!Passw0rd', reason: 'x' }))],
  ['change a region', () => route('admin/regions').POST(req('POST', '/x', { name: 'x', code: 'XX', states: ['Bihar'], reason: 'x' }))],
  ['assign a territory directly', () => route('admin/territories').POST(req('POST', '/x', { regionId: id(), name: 'x', pincodes: ['560001'], reason: 'x' }))],
  ['suspend a distributor directly', () => route('admin/distributors').PATCH(req('PATCH', '/x', { id: String(alpha.distributor._id), status: 'suspended', reason: 'x' }))],
  ['set their own targets', () => route('admin/targets').PUT(req('PUT', '/x', { superDistributorId: String(alpha.sd._id), month, values: { revenue: 1 }, reason: 'x' }))],
  ['change scorecard weights', () => route('admin/scorecard-settings').PATCH(req('PATCH', '/x', { defaultRenewalTarget: 1, reason: 'x' }))],
  ['record a payment', () => route('admin/payments').POST(req('POST', '/x', { merchantId: String(alpha.shop._id), amount: 1 }))],
  // A Distributor's direct actions
  ['create a retailer', () => route('distributor/merchants').POST(req('POST', '/x', { name: 'x', email: 'y@y.test', password: 'Str0ng!Passw0rd' }))],
  ['suspend a retailer directly', () => route('distributor/merchants').PATCH(req('PATCH', '/x', { id: String(alpha.shop._id), status: 'suspended' }))],
  ['add a Sales Executive', () => route('distributor/sales-executives').POST(req('POST', '/x', { name: 'x', email: 'z@z.test', password: 'secret1' }))],
  ['assign a plan', () => route('distributor/retailers/[retailerId]/assign-plan').POST(req('POST', '/x', { planType: 'CORE' }), params({ retailerId: String(alpha.shop._id) }))],
  ['assign a subscription', () => route('subscription/assign').POST(req('POST', '/x', { merchantId: String(alpha.shop._id), planName: 'Core' }))],
  // Campaigns, pricing and money
  ['create a campaign', () => route('campaigns').POST(req('POST', '/x', { name: 'x' }))],
  ['edit a retailer’s campaign', () => route('campaigns/[id]').PUT?.(req('PUT', '/x', { name: 'x' }), params({ id: id() })) ?? Promise.resolve(new Response(null, { status: 405 }))],
  ['create reward ranges', () => route('ranges').POST(req('POST', '/x', { campaignId: id() }))],
  ['create a Lucky Draw', () => route('lucky-draws/campaigns').POST(req('POST', '/x', { name: 'x' }))],
  ['buy a plan', () => route('payment/create-order').POST(req('POST', '/x', { planName: 'Core' }))],
  ['activate a plan', () => route('subscription/activate').POST(req('POST', '/x', { planType: 'CORE' }))],
  ['buy scratch packs', () => route('scratches/purchase-pack').POST(req('POST', '/x', { packQuantity: 1000 }))],
];

describe('a Super Distributor can’t do anything final', () => {
  it.each(WRITES)('refused: %s', async (_name, call) => {
    signInAs(alpha.sd);
    const before = await Promise.all([Account.countDocuments(), Payment.countDocuments(), Subscription.countDocuments()]);
    const res = await call();
    expect([401, 403, 404, 405]).toContain(res.status);
    const after = await Promise.all([Account.countDocuments(), Payment.countDocuments(), Subscription.countDocuments()]);
    expect(after).toEqual(before);
    expect((await Account.findById(alpha.shop._id)).status).toBe('active');
    expect((await Account.findById(alpha.distributor._id)).status).toBe('active');
    expect(mockOrdersCreate).not.toHaveBeenCalled();
  });

  // These routes only checked "signed in"; they refuse the role itself, not by accident of missing data.
  it.each([
    ['buy a plan', () => route('payment/create-order').POST(req('POST', '/x', { planName: 'Core' }))],
    ['activate a plan', () => route('subscription/activate').POST(req('POST', '/x', { planType: 'CORE' }))],
    ['buy scratch packs', () => route('scratches/purchase-pack').POST(req('POST', '/x', { packQuantity: 1000 }))],
  ])('refused because of the role: %s', async (_name, call) => {
    signInAs(alpha.sd);
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Super Distributors supervise/);
  });

  it('can’t approve their own request', async () => {
    signInAs(alpha.sd);
    const created = await (
      await route('approvals').POST(req('POST', '/x', { type: 'SUSPEND_DISTRIBUTOR', payload: { distributorId: String(alpha.distributor._id) }, submit: true }))
    ).json();
    const res = await route('approvals/[id]/[action]').POST(req('POST', '/x', {}), params({ id: created.data._id, action: 'approve' }));
    expect(res.status).toBe(403);
    expect((await Account.findById(alpha.distributor._id)).status).toBe('active');
  });
});

// ─── 3. Every write route audits ─────────────────────────────────────────────

describe('audit coverage', () => {
  const root = path.join(process.cwd(), 'app/api');
  const files = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name === 'route.js' ? [path.join(dir, e.name)] : []));
  const writeRoutes = [
    ...files(path.join(root, 'super-distributor')),
    ...files(path.join(root, 'approvals')),
    ...files(path.join(root, 'distributor')),
    ...['super-distributors', 'regions', 'territories', 'targets', 'scorecard-settings', 'distributors'].flatMap((d) => files(path.join(root, 'admin', d))),
  ].filter((f) => /export async function (POST|PUT|PATCH|DELETE)/.test(fs.readFileSync(f, 'utf8')));

  it.each(writeRoutes.map((f) => [path.relative(process.cwd(), f)]))('%s writes an audit record', (file) => {
    const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    // Direct audit calls, or the approval service, which audits every transition itself.
    expect(src).toMatch(/logAdminAction\(|auditNetworkWrite\(|createRequest\(|transition\(|updateRequest\(/);
  });
});
