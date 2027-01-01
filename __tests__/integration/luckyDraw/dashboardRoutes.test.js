jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/subscriptionAccessGuard', () => ({ checkPlanAccess: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { requireAuth } from '@/lib/auth';
import { checkPlanAccess } from '@/lib/subscriptionAccessGuard';
import { sendSms } from '@/lib/services/luckyDraw/notifier';
import { redeemClaimCode } from '@/lib/services/luckyDraw/redemptionService';
import { GET as listCampaigns } from '@/app/api/lucky-draws/campaigns/route';
import { DELETE as deleteRoute, GET as getCampaign, PATCH as patchCampaign } from '@/app/api/lucky-draws/campaigns/[id]/route';
import { POST as cancelRoute } from '@/app/api/lucky-draws/campaigns/[id]/cancel/route';
import { GET as listEntries } from '@/app/api/lucky-draws/campaigns/[id]/entries/route';
import { GET as exportEntries } from '@/app/api/lucky-draws/campaigns/[id]/entries/export/route';
import { PATCH as patchEntry } from '@/app/api/lucky-draws/campaigns/[id]/entries/[entryId]/route';
import { GET as reportRoute } from '@/app/api/lucky-draws/campaigns/[id]/report/route';
import { PATCH as patchWorkflow } from '@/app/api/lucky-draws/winners/[winnerId]/workflow/route';
import { POST as runDrawRoute } from '@/app/api/lucky-draws/draws/[drawId]/run/route';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { campaignData, createCampaign, createEntry, createOpenDraw, createStoresFor, newId, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';
import { liveToken, postAs } from '../../helpers/luckyDrawQr';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawEntry.init()]));
beforeEach(() => {
  sendSms.mockClear();
  requireAuth.mockReset();
  checkPlanAccess.mockReset();
  checkPlanAccess.mockResolvedValue({ allowed: true, plan: { limits: { maxLuckyDrawCampaigns: -1 } } });
});

const params = (value) => ({ params: Promise.resolve(value) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const asMerchant = (campaign) => requireAuth.mockResolvedValue({ account: { _id: campaign.merchantId, role: 'Merchant' }, error: null });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const PRIZES = [
  { rank: 1, prizeDescription: 'iPhone', prizeValue: 80000, quantity: 1 },
  { rank: 2, prizeDescription: 'Watch', prizeValue: 5000, quantity: 2 },
  { rank: 3, prizeDescription: 'Voucher', prizeValue: 500, quantity: 3 },
];
const BANNER = `data:image/jpeg;base64,${Buffer.from('banner').toString('base64')}`;

describe('editing a Lucky Draw', () => {
  it('lets a draft change anything, including the stores and the banner', async () => {
    const campaign = await createCampaign({ status: 'draft' });
    asMerchant(campaign);
    const body = {
      ...campaignData(),
      name: 'Diwali Mega Lucky Draw',
      drawType: 'live_online',
      minBillAmount: 500,
      prizes: PRIZES,
      bannerUrl: BANNER,
      storeIds: [String(campaign.assignedStores[0].storeId)],
      entryRule: 'one_per_bill',
    };
    const res = await json(await patchCampaign(req('PATCH', '/x', body), params({ id: String(campaign._id) })));
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ name: 'Diwali Mega Lucky Draw', drawType: 'live_online', minBillAmount: 500, bannerUrl: BANNER, allStores: false, entryRule: 'one_per_bill' });
    expect(res.data.prizeTiers).toHaveLength(3);
  });

  it('refuses a banner that is not a picture', async () => {
    const campaign = await createCampaign({ status: 'draft' });
    asMerchant(campaign);
    const res = await json(await patchCampaign(req('PATCH', '/x', { ...campaignData(), prizes: PRIZES, bannerUrl: 'javascript:alert(1)' }), params({ id: String(campaign._id) })));
    expect(res).toMatchObject({ status: 400, error: expect.stringMatching(/JPEG, PNG or WebP/) });
  });

  it('lets a published draw change its name, banner and prizes before the draw, but not its type, rule or dates', async () => {
    const campaign = await createCampaign({ prizeTiers: PRIZES });
    await createOpenDraw(campaign);
    asMerchant(campaign);
    const id = String(campaign._id);

    const ok = await json(await patchCampaign(req('PATCH', '/x', { name: 'New name', bannerUrl: BANNER, prizes: [...PRIZES, { rank: 4, prizeDescription: 'Mug', prizeValue: 100, quantity: 5 }] }), params({ id })));
    expect(ok.status).toBe(200);
    expect(ok.data.prizeTiers).toHaveLength(4);

    const locked = await json(await patchCampaign(req('PATCH', '/x', { drawType: 'physical', endDate: new Date().toISOString() }), params({ id })));
    expect(locked).toMatchObject({ status: 400, error: expect.stringMatching(/can't change after publishing: drawType, endDate/) });
  });

  it('locks a draw once it has run, and finished or cancelled draws', async () => {
    const campaign = await createCampaign({ prizeTiers: PRIZES });
    await createOpenDraw(campaign, { status: 'completed' });
    asMerchant(campaign);
    const res = await json(await patchCampaign(req('PATCH', '/x', { name: 'Too late' }), params({ id: String(campaign._id) })));
    expect(res).toMatchObject({ status: 409, error: expect.stringMatching(/already run/) });

    const ended = await createCampaign({ status: 'ended' });
    asMerchant(ended);
    expect((await patchCampaign(req('PATCH', '/x', { name: 'x' }), params({ id: String(ended._id) }))).status).toBe(409);
  });

  it('answers 404 to another merchant', async () => {
    const campaign = await createCampaign({ status: 'draft' });
    requireAuth.mockResolvedValue({ account: { _id: newId(), role: 'Merchant' }, error: null });
    expect((await patchCampaign(req('PATCH', '/x', { name: 'Mine now' }), params({ id: String(campaign._id) }))).status).toBe(404);
  });
});

describe('cancelling a Lucky Draw', () => {
  it('cancels before the draw, closes the open draw and stops new entries', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign);
    asMerchant(campaign);

    const res = await json(await cancelRoute(req('POST', '/x', { reason: 'Store closed' }), params({ id: String(campaign._id) })));
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: 'cancelled', cancelReason: 'Store closed' });
    expect((await LuckyDraw.findById(draw._id)).status).toBe('cancelled');

    const scan = await json(await verify(postAs('/x', { campaignId: String(campaign._id), token: await liveToken(campaign) })));
    expect(scan).toMatchObject({ status: 409, code: 'NOT_OPEN' });
  });

  it('refuses once the draw has run', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign, { status: 'completed' });
    asMerchant(campaign);
    expect((await cancelRoute(req('POST', '/x', {}), params({ id: String(campaign._id) }))).status).toBe(409);
  });
});

describe('deleting a Lucky Draw', () => {
  const del = (campaign) => deleteRoute(req('DELETE', '/x'), params({ id: String(campaign._id) }));

  it('deletes a draft, and a published draw nobody has entered, with its open draw', async () => {
    const draft = await createCampaign({ status: 'draft' });
    asMerchant(draft);
    expect((await del(draft)).status).toBe(200);
    expect(await LuckyDrawCampaign.exists({ _id: draft._id })).toBeNull();

    const quiet = await createCampaign();
    await createOpenDraw(quiet);
    asMerchant(quiet);
    expect((await json(await listCampaigns())).data[0].canDelete).toBe(true);
    expect((await del(quiet)).status).toBe(200);
    expect(await LuckyDraw.countDocuments({ campaignId: quiet._id })).toBe(0);
    const LuckyDrawAuditLog = require('@/models/luckyDrawAuditLogModel').default;
    expect(await LuckyDrawAuditLog.findOne({ campaignId: quiet._id, action: 'campaign_deleted' })).not.toBeNull();
  });

  it('keeps draws with entries or that have run, and says why', async () => {
    const entered = await createCampaign();
    await createEntry(entered, await createOpenDraw(entered));
    asMerchant(entered);
    expect((await json(await listCampaigns())).data[0].canDelete).toBe(false);
    expect(await json(await del(entered))).toMatchObject({ status: 409, error: expect.stringMatching(/Cancel it instead/) });

    const finished = await createCampaign({ status: 'ended' });
    asMerchant(finished);
    expect(await json(await del(finished))).toMatchObject({ status: 409, error: expect.stringMatching(/kept for your records/) });
    expect(await LuckyDrawCampaign.exists({ _id: finished._id })).not.toBeNull();
  });

  it('answers 404 to another merchant', async () => {
    const draft = await createCampaign({ status: 'draft' });
    requireAuth.mockResolvedValue({ account: { _id: newId(), role: 'Merchant' }, error: null });
    expect((await del(draft)).status).toBe(404);
    expect(await LuckyDrawCampaign.exists({ _id: draft._id })).not.toBeNull();
  });
});

describe('the campaign list', () => {
  it('counts entries, eligible entries, winners, stores and prizes', async () => {
    const campaign = await createCampaign({ prizeTiers: PRIZES, bannerUrl: BANNER });
    const draw = await createOpenDraw(campaign);
    await createEntry(campaign, draw);
    await createEntry(campaign, draw);
    await createEntry(campaign, draw, { status: 'disqualified' });
    asMerchant(campaign);

    const res = await json(await listCampaigns());
    expect(res.data[0]).toMatchObject({ entryCount: 3, eligibleCount: 2, winnerCount: 0, storeCount: 1, prizeCount: 6 });
    // The list never carries the (large) banner picture.
    expect(res.data[0].bannerUrl).toBeUndefined();
  });
});

describe('the entries table', () => {
  async function seeded() {
    const pune = { storeId: newId(), storeName: 'Pune', city: 'Pune', latitude: 18.5, longitude: 73.8, status: 'active' };
    const campaign = await createCampaign({ assignedStores: [...campaignData().assignedStores, pune] });
    const draw = await createOpenDraw(campaign);
    const a = await createEntry(campaign, draw, { customerName: 'Asha Verma', entryCode: 'LD-2026-000101' });
    const b = await createEntry(campaign, draw, { customerName: 'Ravi Kumar', storeId: pune.storeId, status: 'disqualified', statusReason: 'Fake number' });
    const c = await createEntry(campaign, draw, { customerName: '=HYPERLINK("x")', customerEmail: 'c@example.com' });
    await LuckyDrawEntry.collection.updateOne({ _id: c._id }, { $set: { createdAt: new Date('2026-01-05T10:00:00Z') } });
    asMerchant(campaign);
    return { campaign, draw, pune, a, b, c };
  }
  const get = (campaign, query = '') => listEntries(req('GET', `/api/lucky-draws/campaigns/${campaign._id}/entries${query}`), params({ id: String(campaign._id) }));

  it('filters by search, store, status and date, a page at a time', async () => {
    const { campaign, pune, a } = await seeded();
    expect((await json(await get(campaign, '?q=LD-2026-000101'))).data.entries.map((e) => String(e._id))).toEqual([String(a._id)]);
    expect((await json(await get(campaign, '?q=ravi'))).data.total).toBe(1);
    expect((await json(await get(campaign, `?storeId=${pune.storeId}`))).data.entries[0].storeName).toBe('Pune');
    expect((await json(await get(campaign, '?status=disqualified'))).data.entries[0]).toMatchObject({ customerName: 'Ravi Kumar', statusReason: 'Fake number' });
    expect((await json(await get(campaign, '?status=eligible'))).data.total).toBe(2);
    expect((await json(await get(campaign, '?from=2026-01-05&to=2026-01-05'))).data.total).toBe(1);

    const page = (await json(await get(campaign, '?limit=2&page=2'))).data;
    expect(page).toMatchObject({ total: 3, overall: 3, page: 2, pageSize: 2, pages: 2 });
    expect(page.entries).toHaveLength(1);
  });

  it('refuses bad filters', async () => {
    const { campaign } = await seeded();
    expect((await get(campaign, '?status=winning')).status).toBe(400);
    expect((await get(campaign, '?from=yesterday')).status).toBe(400);
    expect((await get(campaign, '?storeId=nope')).status).toBe(400);
  });

  it('exports the filtered entries as CSV with full numbers and no live formulas', async () => {
    const { campaign, a } = await seeded();
    const res = await exportEntries(req('GET', `/api/lucky-draws/campaigns/${campaign._id}/entries/export?status=eligible`), params({ id: String(campaign._id) }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="diwali-lucky-draw-entries.csv"/);
    const text = await res.text();
    const lines = text.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(text).toContain(a.customerPhone);
    expect(text).not.toContain('Ravi Kumar');
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('keeps the export to the store owner', async () => {
    const { campaign } = await seeded();
    requireAuth.mockResolvedValue({ account: { _id: newId(), role: 'Store_Staff' }, error: null });
    expect((await exportEntries(req('GET', '/x'), params({ id: String(campaign._id) }))).status).toBe(403);
  });

  it('disqualifies with a reason, reinstates, and refuses once the draw has run', async () => {
    const { campaign, draw, a } = await seeded();
    const patch = (body) => patchEntry(req('PATCH', '/x', body), params({ id: String(campaign._id), entryId: String(a._id) }));

    expect((await json(await patch({ status: 'disqualified' }))).status).toBe(400);
    const out = await json(await patch({ status: 'disqualified', reason: 'Same person twice' }));
    expect(out).toMatchObject({ status: 200, data: { status: 'disqualified', statusReason: 'Same person twice' } });
    expect((await json(await patch({ status: 'eligible' }))).data.status).toBe('eligible');

    await LuckyDraw.updateOne({ _id: draw._id }, { $set: { status: 'completed' } });
    expect((await patch({ status: 'disqualified', reason: 'Late' })).status).toBe(409);
  });
});

describe('running a draw, the winners and the report', () => {
  async function ranDraw() {
    const campaign = await createCampaign({ prizeTiers: PRIZES, startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() - DAY), revealDate: new Date(Date.now() - DAY) });
    const draw = await createOpenDraw(campaign, { drawDate: new Date(Date.now() - DAY) });
    const entries = [];
    for (let i = 0; i < 8; i += 1) entries.push(await createEntry(campaign, draw, { entryCode: `LD-2026-00${1000 + i}`, customerPhone: nextPhone() }));
    await createEntry(campaign, draw, { status: 'disqualified' });
    asMerchant(campaign);
    const run = await json(await runDrawRoute(req('POST', '/x'), params({ drawId: String(draw._id) })));
    expect(run.status).toBe(200);
    return { campaign, draw, entries };
  }

  it('copies the entry id and store onto each winner and marks entry results', async () => {
    const { campaign, draw } = await ranDraw();
    const winners = await LuckyDrawWinner.find({ drawId: draw._id }).lean();
    expect(winners).toHaveLength(6);
    for (const w of winners) {
      expect(w.entryCode).toMatch(/^LD-2026-/);
      expect(w.storeName).toBe('Main Store');
      // The SMS went out, so the follow-up moved on to "contacted".
      expect(w.workflowStatus).toBe('contacted');
      expect(w.workflowHistory.map((h) => h.status)).toEqual(['selected', 'contacted']);
    }
    const counts = await LuckyDrawEntry.aggregate([{ $match: { campaignId: campaign._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
    expect(Object.fromEntries(counts.map((c) => [c._id, c.n]))).toEqual({ winner: 6, non_winner: 2, disqualified: 1 });
  });

  it('shows the winners with entry id, store and status on the draw page', async () => {
    const { campaign } = await ranDraw();
    const detail = await json(await getCampaign(req('GET', '/x'), params({ id: String(campaign._id) })));
    expect(detail.data.winners[0]).toMatchObject({ rank: 1, entryCode: expect.stringMatching(/^LD-/), storeName: 'Main Store', workflowStatus: 'contacted' });
  });

  it('records the follow-up, keeps the history, and uses up the claim code on delivery', async () => {
    const { draw } = await ranDraw();
    const [winner] = await LuckyDrawWinner.find({ drawId: draw._id, rank: 1 }).lean();
    const patch = (body) => patchWorkflow(req('PATCH', '/x', body), params({ winnerId: String(winner._id) }));

    expect((await json(await patch({ status: 'confirmed', note: 'ID checked' }))).data.workflowStatus).toBe('confirmed');
    expect((await patch({ status: 'confirmed' })).status).toBe(409);
    expect((await patch({ status: 'flying' })).status).toBe(400);

    const delivered = await json(await patch({ status: 'prize_delivered' }));
    expect(delivered.data).toMatchObject({ workflowStatus: 'prize_delivered', status: 'redeemed' });
    expect(delivered.data.workflowHistory.map((h) => h.status)).toEqual(['selected', 'contacted', 'confirmed', 'prize_delivered']);
    expect((await patch({ status: 'unreachable' })).status).toBe(409);
  });

  it('needs a reason to reject, and a rejected winner\'s code stops working', async () => {
    const { campaign, draw } = await ranDraw();
    const [winner] = await LuckyDrawWinner.find({ drawId: draw._id, rank: 2 }).lean();
    const patch = (body) => patchWorkflow(req('PATCH', '/x', body), params({ winnerId: String(winner._id) }));
    expect((await patch({ status: 'rejected' })).status).toBe(400);
    expect((await patch({ status: 'rejected', note: 'Staff member, not eligible' })).status).toBe(200);

    await Account.collection.insertOne({ _id: campaign.merchantId, role: 'Merchant', email: `m${campaign.merchantId}@t.test` });
    await expect(redeemClaimCode({ claimCode: winner.claimCode, account: { _id: campaign.merchantId, role: 'Merchant' } })).rejects.toThrow(/withdrawn/);
  });

  it('reports entries by status, store, day and verification, and winners by follow-up', async () => {
    const { campaign } = await ranDraw();
    const report = (await json(await reportRoute(req('GET', '/x'), params({ id: String(campaign._id) })))).data;
    expect(report.totals).toMatchObject({ entries: 9, eligible: 8, disqualified: 1, winners: 6 });
    expect(report.byStore).toEqual([{ storeId: String(campaign.assignedStores[0].storeId), storeName: 'Main Store', entries: 9 }]);
    expect(report.byDay.reduce((sum, d) => sum + d.entries, 0)).toBe(9);
    expect(report.winnersByStatus).toEqual({ contacted: 6 });
  });
});

it('the stores fixture is shared', async () => {
  const campaign = await createCampaign({}, { withStores: false });
  await createStoresFor(campaign);
  expect(await LuckyDrawCampaign.countDocuments()).toBe(1);
});
