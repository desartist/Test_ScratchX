/**
 * Network campaign monitor (P1 step 5): Instant Win and Lucky Draw campaigns of a network,
 * sorted into Active / Upcoming / Paused / Completed, with counts only — never shopper data —
 * and never another network's campaigns. The distributor's Campaign Support lists Lucky Draws.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Campaign from '@/models/campaignModel';
import CustomerParticipation from '@/models/customerParticipationModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { listNetworkCampaigns, instantWinTab, luckyDrawTab } from '@/lib/services/network/campaignMonitor';
import { GET as monitorGET } from '@/app/api/super-distributor/campaigns/route';
import { GET as supportGET } from '@/app/api/distributor/campaigns/route';

const DAY = 864e5;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `c${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (url) => new Request(`http://localhost${url}`);
const at = (days) => new Date(Date.now() + days * DAY);

const iw = (merchant, extra) =>
  Campaign.collection.insertOne({ merchantId: merchant._id, campaignName: 'Diwali Scratch', status: 'active', startDate: at(-5), endDate: at(20), allocated_scratch_cards: 100, used_scratch_cards: 40, redeemed_scratch_cards: 10, ...extra });
const ld = (merchant, extra) =>
  LuckyDrawCampaign.collection.insertOne({ merchantId: merchant._id, name: 'Mega Draw', status: 'active', drawType: 'digital', startDate: at(-3), endDate: at(10), entryTarget: 500, prizeTiers: [{ rank: 1 }], ...extra });

let sd;
let dist;
let shop;
let outsider;
beforeEach(async () => {
  requireAuth.mockReset();
  sd = await make('Super_Distributor');
  dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Kochi Mart' } });
  outsider = await make('Merchant', { parentId: (await make('Distributor'))._id, profile: { storeName: 'Elsewhere' } });
});

it('sorts campaigns into tabs', () => {
  const now = new Date();
  expect(instantWinTab({ status: 'draft' }, now)).toBe(null);
  expect(instantWinTab({ status: 'active', startDate: at(2), endDate: at(9) }, now)).toBe('upcoming');
  expect(instantWinTab({ status: 'paused', startDate: at(-2), endDate: at(9) }, now)).toBe('paused');
  expect(instantWinTab({ status: 'active', startDate: at(-9), endDate: at(-1) }, now)).toBe('completed');
  expect(luckyDrawTab({ status: 'suspended' }, now)).toBe('paused');
  expect(luckyDrawTab({ status: 'active', startDate: at(1) }, now)).toBe('upcoming');
  expect(luckyDrawTab({ status: 'cancelled' }, now)).toBe('completed');
  expect(luckyDrawTab({ status: 'draft' }, now)).toBe(null);
});

it('lists the network’s campaigns with counts, and nothing else', async () => {
  const { insertedId: liveId } = await iw(shop, { endDate: at(3) });
  await iw(shop, { campaignName: 'Later', startDate: at(5), endDate: at(30) });
  await iw(shop, { campaignName: 'Draft one', status: 'draft' });
  await iw(outsider, { campaignName: 'Not mine' });
  await CustomerParticipation.collection.insertMany([
    { merchant_id: shop._id, campaign_id: liveId, customerPhone: '9999999999', createdAt: new Date() },
    { merchant_id: shop._id, campaign_id: liveId, customerPhone: '8888888888', createdAt: new Date() },
  ]);
  const { insertedId: drawId } = await ld(shop);
  await LuckyDrawEntry.collection.insertMany([
    { campaignId: drawId, customerPhone: '9000000001', customerName: 'Asha', status: 'eligible' },
    { campaignId: drawId, customerPhone: '9000000002', customerName: 'Ravi', status: 'disqualified' },
    { campaignId: drawId, customerPhone: '9000000003', customerName: 'Mina' },
  ]);
  await LuckyDrawWinner.collection.insertOne({ campaignId: drawId, customerPhone: '9000000001', status: 'redeemed' });
  const drawDate = at(12);
  await LuckyDraw.collection.insertOne({ campaignId: drawId, status: 'scheduled', drawDate });
  await ld(shop, { name: 'Paused draw', status: 'paused' });

  const scope = await getNetworkScope(sd);
  const res = await listNetworkCampaigns(scope, { tab: 'active' });
  expect(res.counts).toEqual({ active: 2, upcoming: 1, paused: 1, completed: 0 });
  expect(res.endingSoon).toBe(1);
  const byName = Object.fromEntries(res.campaigns.map((c) => [c.name, c]));
  expect(byName['Diwali Scratch']).toMatchObject({ kind: 'instant_win', scans: 2, allocated: 100, used: 40, redeemed: 10, endingSoon: true, noScans: false });
  expect(byName['Mega Draw']).toMatchObject({ kind: 'lucky_draw', entries: 3, eligible: 2, entryTarget: 500, winners: 1, redeemed: 1 });
  expect(new Date(byName['Mega Draw'].drawDate).getTime()).toBe(drawDate.getTime()); // the scheduled draw, not the end date
  expect(byName['Diwali Scratch'].retailer.name).toBe('Kochi Mart');
  // Counts only: no shopper data anywhere in the response.
  const text = JSON.stringify(res);
  for (const secret of ['9999999999', '9000000001', 'Asha', 'customerPhone', 'customerName']) expect(text).not.toContain(secret);

  expect((await listNetworkCampaigns(scope, { tab: 'active', kind: 'lucky_draw' })).campaigns.map((c) => c.name)).toEqual(['Mega Draw']);
  expect((await listNetworkCampaigns(scope, { tab: 'active', q: 'kochi' })).total).toBe(2);
  await expect(listNetworkCampaigns(scope, { merchantId: String(outsider._id) })).rejects.toMatchObject({ statusCode: 404 });
});

it('the route: Super Distributors only; Super_Admin read-only with a network named', async () => {
  await iw(shop);
  signInAs(sd);
  const res = await monitorGET(req('/api/super-distributor/campaigns?tab=active'));
  expect(res.status).toBe(200);
  expect((await res.json()).data.total).toBe(1);
  signInAs(dist);
  expect((await monitorGET(req('/api/super-distributor/campaigns'))).status).toBe(403);
  signInAs(await make('Super_Admin'));
  expect((await monitorGET(req(`/api/super-distributor/campaigns?superDistributorId=${sd._id}`))).status).toBe(200);
  expect((await monitorGET(req('/api/super-distributor/campaigns?tab=nope&superDistributorId=' + sd._id))).status).toBe(400);
});

it('Campaign Support lists the distributor’s Lucky Draws too', async () => {
  await iw(shop);
  await ld(shop);
  await ld(shop, { name: 'Done draw', status: 'ended' });
  await ld(outsider, { name: 'Not mine' });
  signInAs(dist);
  const body = await (await supportGET(req('/api/distributor/campaigns'))).json();
  expect(body.campaigns).toHaveLength(1);
  expect(body.luckyDraws.map((d) => d.name)).toEqual(['Mega Draw']);
  const ended = await (await supportGET(req('/api/distributor/campaigns?status=ended'))).json();
  expect(ended.luckyDraws.map((d) => d.name)).toEqual(['Done draw']);
});
