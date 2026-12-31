/**
 * A retailer has at most one active Lucky Draw (activeSlotService), on every way a draw becomes active.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/subscriptionAccessGuard', () => ({ checkPlanAccess: jest.fn() }));
jest.mock('@/lib/luckyDraw/http', () => ({ ...jest.requireActual('@/lib/luckyDraw/response'), requireMerchant: jest.fn() }));

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawAuditLog from '@/models/luckyDrawAuditLogModel';
import { checkPlanAccess } from '@/lib/subscriptionAccessGuard';
import { requireMerchant } from '@/lib/luckyDraw/http';
import * as openDraw from '@/lib/services/luckyDraw/openDraw';
import { setCampaignStatus } from '@/lib/services/luckyDraw/campaignService';
import { suspendCampaign, unsuspendCampaign } from '@/lib/services/luckyDraw/adminService';
import { runDraw } from '@/lib/services/luckyDraw/drawService';
import { PATCH } from '@/app/api/lucky-draws/campaigns/[id]/status/route';
import { createCampaign, createEntry, createOpenDraw, newId, DAY } from '../../helpers/luckyDrawFixtures';

const NOW = new Date();
const admin = { _id: newId(), role: 'Super_Admin' };
beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawCampaign.init()]));
beforeEach(() => checkPlanAccess.mockResolvedValue({ allowed: true, plan: { limits: { maxLuckyDrawCampaigns: 3 } } }));
afterEach(() => jest.restoreAllMocks());

let merchantId;
beforeEach(() => { merchantId = newId(); });
const make = (name, extra = {}) => createCampaign({ merchantId, name, status: 'paused', ...extra });
const start = (c, options) => setCampaignStatus(String(merchantId), String(c._id), 'active', NOW, options);
const pause = (c) => setCampaignStatus(String(merchantId), String(c._id), 'paused', NOW);
const statusOf = async (c) => (await LuckyDrawCampaign.findById(c._id).lean()).status;
const activeCount = () => LuckyDrawCampaign.countDocuments({ merchantId, status: 'active', endDate: { $gt: NOW } });

it('refuses a second active draw, naming the first, which stays active', async () => {
  const [a, b] = [await make('Welcome Offer'), await make('Diwali Draw')];
  await start(a);
  await expect(start(b)).rejects.toMatchObject({
    statusCode: 409, code: 'ANOTHER_DRAW_ACTIVE', message: expect.stringContaining('Welcome Offer'), details: { activeDraw: { id: String(a._id), name: 'Welcome Offer', more: 0 } },
  });
  expect([await statusOf(a), await statusOf(b)]).toEqual(['active', 'paused']);
  // Paused, the place is free; and the first can't come back while the second is active.
  await pause(a);
  await start(b);
  await expect(start(a)).rejects.toMatchObject({ code: 'ANOTHER_DRAW_ACTIVE' });
});

it('only one of several starts at the same moment succeeds', async () => {
  const draws = await Promise.all(['A', 'B', 'C', 'D'].map((n) => make(n)));
  const results = await Promise.allSettled(draws.map((c) => start(c)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of results.filter((x) => x.status === 'rejected')) expect(r.reason.code).toBe('ANOTHER_DRAW_ACTIVE');
  expect(await activeCount()).toBe(1);
});

it('switches at the same moment also leave exactly one active', async () => {
  const [a, b, c] = [await make('A'), await make('B'), await make('C')];
  await start(a);
  await Promise.allSettled([start(b, { pauseCurrent: true }), start(c, { pauseCurrent: true })]);
  expect(await activeCount()).toBe(1);
});

it('counts a draw that opens later, but not one whose entries have closed or another retailer\'s', async () => {
  const later = await make('Opens later', { startDate: new Date(NOW.getTime() + 5 * DAY) });
  const next = await make('Next');
  await start(later);
  await expect(start(next)).rejects.toMatchObject({ code: 'ANOTHER_DRAW_ACTIVE' });

  const other = await createCampaign({ status: 'paused' });
  await expect(setCampaignStatus(String(other.merchantId), String(other._id), 'active', NOW)).resolves.toMatchObject({ status: 'active' });

  // Entries closed: it only waits for its winners, even while it still holds the old place.
  await LuckyDrawCampaign.updateOne({ _id: later._id }, { $set: { startDate: new Date(NOW.getTime() - 5 * DAY), endDate: new Date(NOW.getTime() - 1000) } });
  await expect(start(next)).resolves.toMatchObject({ status: 'active' });
  expect(await statusOf(later)).toBe('active');
});

it('leaves draws from before the rule alone, but starts no more until they are done', async () => {
  const old = await Promise.all(['Old 1', 'Old 2'].map((n) => make(n, { status: 'active' })));
  const next = await make('Next');
  await expect(start(next)).rejects.toMatchObject({ code: 'ANOTHER_DRAW_ACTIVE', message: expect.stringContaining('and 1 more are active'), details: { activeDraw: { more: 1 } } });
  expect(await Promise.all(old.map(statusOf))).toEqual(['active', 'active']);
  // Asked to, it pauses both.
  await start(next, { pauseCurrent: true });
  expect(await Promise.all(old.map(statusOf))).toEqual(['paused', 'paused']);
});

it('pauseCurrent pauses the running draw, keeps its entries and draw, and starts this one', async () => {
  const [a, b] = [await make('A', { endDate: new Date(NOW.getTime() + DAY) }), await make('B')];
  await start(a);
  const draw = await LuckyDraw.findOne({ campaignId: a._id, status: 'scheduled' });
  await createEntry(a, draw);
  await start(b, { pauseCurrent: true });
  expect([await statusOf(a), await statusOf(b)]).toEqual(['paused', 'active']);
  expect(await LuckyDrawEntry.countDocuments({ campaignId: a._id })).toBe(1);
  expect((await LuckyDraw.findById(draw._id)).status).toBe('scheduled');
  const log = await LuckyDrawAuditLog.find({ merchantId }).sort({ _id: 1 }).lean();
  expect(log.map((l) => [String(l.campaignId), l.action])).toEqual([[String(a._id), 'campaign_resumed'], [String(a._id), 'campaign_paused'], [String(b._id), 'campaign_resumed']]);

  // The paused draw can still be drawn on its date.
  const done = await runDraw(draw._id, { source: 'manual', now: new Date(NOW.getTime() + 2 * DAY) });
  expect(done.winners).toHaveLength(1);
});

it('a switch that can\'t start the new draw leaves the running one active', async () => {
  const [a, ended] = [await make('A'), await make('Over', { startDate: new Date(NOW.getTime() - 3 * DAY), endDate: new Date(NOW.getTime() - DAY) })];
  await start(a);
  await expect(start(ended, { pauseCurrent: true })).rejects.toThrow(/end date/i);
  expect(await statusOf(a)).toBe('active');

  // Also when it breaks half way.
  const b = await make('B');
  jest.spyOn(openDraw, 'ensureOpenDraw').mockRejectedValueOnce(new Error('db down'));
  await expect(start(b, { pauseCurrent: true })).rejects.toThrow('db down');
  expect([await statusOf(a), await statusOf(b)]).toEqual(['active', 'paused']);
  await expect(start(b)).rejects.toMatchObject({ code: 'ANOTHER_DRAW_ACTIVE' });
});

it('a lifted suspension comes back active, or paused when another draw was started meanwhile', async () => {
  const a = await make('A');
  await start(a);
  await suspendCampaign(String(a._id), { reason: 'Check', account: admin });
  expect(await unsuspendCampaign(String(a._id), { account: admin })).toMatchObject({ status: 'active', heldPaused: false });
  const b = await make('B');
  await expect(start(b)).rejects.toMatchObject({ code: 'ANOTHER_DRAW_ACTIVE' });

  await suspendCampaign(String(a._id), { reason: 'Check', account: admin });
  await start(b);
  expect(await unsuspendCampaign(String(a._id), { account: admin })).toMatchObject({ status: 'paused', heldPaused: true });
  expect(await activeCount()).toBe(1);
});

it('the route answers 409 with the active draw, and switches when asked to', async () => {
  requireMerchant.mockResolvedValue({ error: null, merchantId: String(merchantId) });
  const [a, b] = [await make('A'), await make('B')];
  await start(a);
  const patch = async (c, body) => {
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(c._id) }) });
    return { status: res.status, ...(await res.json()) };
  };
  expect(await patch(b, { status: 'active' })).toMatchObject({ status: 409, code: 'ANOTHER_DRAW_ACTIVE', details: { activeDraw: { id: String(a._id), name: 'A' } } });
  expect(await patch(b, { status: 'active', pauseCurrent: 'yes' })).toMatchObject({ status: 409 });
  expect(await patch(b, { status: 'active', pauseCurrent: true })).toMatchObject({ status: 200, data: { status: 'active' } });
  expect(await statusOf(a)).toBe('paused');
});
