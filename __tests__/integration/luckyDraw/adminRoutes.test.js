jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawRedrawRequest from '@/models/luckyDrawRedrawRequestModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { requireAuth } from '@/lib/auth';
import { sendSms } from '@/lib/services/luckyDraw/notifier';
import { runDraw } from '@/lib/services/luckyDraw/drawService';
import { getEntryStatus } from '@/lib/services/luckyDraw/entryService';
import { getPublicReveal } from '@/lib/services/luckyDraw/revealService';
import { redeemClaimCode } from '@/lib/services/luckyDraw/redemptionService';
import { GET as adminList } from '@/app/api/admin/lucky-draws/route';
import { GET as adminDetail } from '@/app/api/admin/lucky-draws/[id]/route';
import { GET as adminEntries } from '@/app/api/admin/lucky-draws/[id]/entries/route';
import { PATCH as adminEntryStatus } from '@/app/api/admin/lucky-draws/[id]/entries/[entryId]/route';
import { POST as suspendRoute } from '@/app/api/admin/lucky-draws/[id]/suspend/route';
import { POST as unsuspendRoute } from '@/app/api/admin/lucky-draws/[id]/unsuspend/route';
import { GET as listRequests } from '@/app/api/admin/lucky-draws/redraw-requests/route';
import { POST as decideRequest } from '@/app/api/admin/lucky-draws/redraw-requests/[requestId]/route';
import { GET as auditRoute } from '@/app/api/admin/lucky-draws/audit/route';
import { POST as requestReplacementRoute } from '@/app/api/lucky-draws/winners/[winnerId]/replacement/route';
import { PATCH as patchWorkflow } from '@/app/api/lucky-draws/winners/[winnerId]/workflow/route';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { createCampaign, createEntry, createOpenDraw, newId, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';
import { liveToken, postAs } from '../../helpers/luckyDrawQr';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), LuckyDrawRedrawRequest.init()]));
beforeEach(() => {
  sendSms.mockClear();
  requireAuth.mockReset();
});

const params = (value) => ({ params: Promise.resolve(value) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const req = (method, url, body) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const as = (account) => requireAuth.mockResolvedValue({ account, error: null });
const superAdmin = { _id: newId(), role: 'Super_Admin' };
const PRIZES = [
  { rank: 1, prizeDescription: 'iPhone', prizeValue: 80000, quantity: 1 },
  { rank: 2, prizeDescription: 'Watch', prizeValue: 5000, quantity: 1 },
];

async function finishedDraw(customers = 6) {
  const campaign = await createCampaign({ prizeTiers: PRIZES, startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() - DAY) });
  const draw = await createOpenDraw(campaign, { drawDate: new Date(Date.now() - DAY) });
  for (let i = 0; i < customers; i += 1) await createEntry(campaign, draw, { customerPhone: nextPhone(), entryCode: `LD-2026-0${String(2000 + i)}` });
  await runDraw(String(draw._id), { source: 'manual', accountId: campaign.merchantId });
  const merchant = { _id: campaign.merchantId, role: 'Merchant' };
  return { campaign, draw, merchant };
}

describe('access', () => {
  it('lets Super Admin in, Admin team members by sub-role, and nobody else', async () => {
    await createCampaign();
    as(superAdmin);
    expect((await adminList(req('GET', '/api/admin/lucky-draws'))).status).toBe(200);
    as({ _id: newId(), role: 'Admin', profile: { adminRole: 'Support' } });
    expect((await adminList(req('GET', '/api/admin/lucky-draws'))).status).toBe(200);
    as({ _id: newId(), role: 'Admin', profile: { adminRole: 'Finance' } });
    expect((await adminList(req('GET', '/api/admin/lucky-draws'))).status).toBe(403);
    as({ _id: newId(), role: 'Merchant' });
    expect((await adminList(req('GET', '/api/admin/lucky-draws'))).status).toBe(403);
  });

  it('keeps redraw approval to Super Admin only', async () => {
    as({ _id: newId(), role: 'Admin', profile: { adminRole: 'Operations' } });
    expect((await decideRequest(req('POST', '/x', { decision: 'approve' }), params({ requestId: String(newId()) }))).status).toBe(403);
  });
});

describe('the platform list', () => {
  it('lists every retailer\'s draws with platform totals and searches by draw or retailer', async () => {
    const merchantId = newId();
    await Account.collection.insertOne({ _id: merchantId, role: 'Merchant', email: 'shop@example.com', businessInfo: { businessName: 'Sharma Electronics' } });
    const mine = await createCampaign({ merchantId, name: 'Diwali Dhamaka' });
    await createEntry(mine, await createOpenDraw(mine));
    await createCampaign({ name: 'Other draw', status: 'paused' });
    as(superAdmin);

    const all = await json(await adminList(req('GET', '/api/admin/lucky-draws')));
    expect(all.data.stats).toMatchObject({ campaigns: 2, active: 1, retailers: 2, entries: 1 });
    const bySeller = await json(await adminList(req('GET', '/api/admin/lucky-draws?q=sharma')));
    expect(bySeller.data.campaigns).toHaveLength(1);
    expect(bySeller.data.campaigns[0]).toMatchObject({ name: 'Diwali Dhamaka', merchantName: 'Sharma Electronics', entryCount: 1 });
    expect((await json(await adminList(req('GET', '/api/admin/lucky-draws?status=paused')))).data.total).toBe(1);
  });
});

describe('suspending a draw', () => {
  it('stops entries and draws until lifted, then restores the old status, all audited', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign);
    as(superAdmin);
    const id = String(campaign._id);

    expect((await suspendRoute(req('POST', '/x', {}), params({ id }))).status).toBe(400);
    const suspended = await json(await suspendRoute(req('POST', '/x', { reason: 'Complaints about fake prizes' }), params({ id })));
    expect(suspended.data).toMatchObject({ status: 'suspended', suspendedFromStatus: 'active' });

    const scan = await json(await verify(postAs('/x', { campaignId: id, token: await liveToken(campaign) })));
    expect(scan).toMatchObject({ status: 409, code: 'NOT_OPEN' });

    const lifted = await json(await unsuspendRoute(req('POST', '/x', {}), params({ id })));
    expect(lifted.data.status).toBe('active');

    const audit = await json(await auditRoute(req('GET', '/api/admin/lucky-draws/audit')));
    expect(audit.data.map((a) => a.action)).toEqual(['campaign_unsuspended', 'campaign_suspended']);
    expect(audit.data[1]).toMatchObject({ reason: 'Complaints about fake prizes', actorRole: 'Super_Admin' });
  });
});

describe('investigating entries', () => {
  it('flags entries from one network or one email on several numbers, with masked contacts', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign);
    for (let i = 0; i < 3; i += 1) await createEntry(campaign, draw, { clientIpHash: 'samenetwork' });
    await createEntry(campaign, draw, { customerEmail: 'one@example.com' });
    await createEntry(campaign, draw, { customerEmail: 'one@example.com' });
    const clean = await createEntry(campaign, draw);
    as(superAdmin);
    const id = String(campaign._id);

    const all = await json(await adminEntries(req('GET', `/api/admin/lucky-draws/${id}/entries`), params({ id })));
    expect(all.data.total).toBe(6);
    expect(all.data.suspiciousGroups).toEqual({ sharedNetworks: 1, sharedEmails: 1 });
    expect(all.data.entries[0].customerPhone).toMatch(/^XXXXXX\d{4}$/);

    const flagged = await json(await adminEntries(req('GET', `/api/admin/lucky-draws/${id}/entries?suspicious=1`), params({ id })));
    expect(flagged.data.total).toBe(5);
    expect(flagged.data.entries.map((e) => e.flags[0])).toEqual(expect.arrayContaining(['3 entries from one network', 'Email used with 2 mobile numbers']));

    const out = await json(await adminEntryStatus(req('PATCH', '/x', { status: 'disqualified', reason: 'Bulk entries' }), params({ id, entryId: String(clean._id) })));
    expect(out.data.status).toBe('disqualified');
  });
});

describe('replacing a winner (admin-approved redraw)', () => {
  it('needs the winner rejected or unreachable first, then one open request', async () => {
    const { draw, merchant } = await finishedDraw();
    const winner = await LuckyDrawWinner.findOne({ drawId: draw._id, rank: 1 }).lean();
    as(merchant);
    const ask = () => requestReplacementRoute(req('POST', '/x', { reason: 'Did not answer for a week' }), params({ winnerId: String(winner._id) }));

    expect((await ask()).status).toBe(409);
    await patchWorkflow(req('PATCH', '/x', { status: 'unreachable', note: 'No answer' }), params({ winnerId: String(winner._id) }));
    expect((await ask()).status).toBe(201);
    expect((await ask()).status).toBe(409);
  });

  it('on approval draws a new winner for the same prize, keeps the old one as replaced, and audits it', async () => {
    const { campaign, draw, merchant } = await finishedDraw();
    const old = await LuckyDrawWinner.findOne({ drawId: draw._id, rank: 1 }).lean();
    as(merchant);
    await patchWorkflow(req('PATCH', '/x', { status: 'rejected', note: 'Store employee' }), params({ winnerId: String(old._id) }));
    const asked = await json(await requestReplacementRoute(req('POST', '/x', { reason: 'Employees may not win' }), params({ winnerId: String(old._id) })));
    sendSms.mockClear();

    as(superAdmin);
    const queue = await json(await listRequests(req('GET', '/api/admin/lucky-draws/redraw-requests?status=pending')));
    expect(queue.data[0]).toMatchObject({ campaignName: campaign.name, winner: { rank: 1, workflowStatus: 'rejected' } });

    const decided = await json(await decideRequest(req('POST', '/x', { decision: 'approve' }), params({ requestId: String(asked.data._id) })));
    expect(decided.status).toBe(200);
    const replacement = decided.data.replacement;
    expect(replacement).toMatchObject({ rank: 1, prizeDescription: 'iPhone', replacesWinnerId: String(old._id), workflowStatus: 'contacted' });

    const current = await LuckyDrawWinner.find({ drawId: draw._id }).lean();
    // The new winner is not anyone who already won in this draw.
    expect(current.filter((w) => w.customerPhone === replacement.customerPhone)).toHaveLength(1);
    const replaced = current.find((w) => String(w._id) === String(old._id));
    expect(replaced.supersededAt).toBeTruthy();
    expect(String(replaced.supersededByWinnerId)).toBe(String(replacement._id));
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms.mock.calls[0][0]).toBe(replacement.customerPhone);
    expect((await LuckyDrawEntry.findById(replacement.entryId)).status).toBe('winner');

    // A decided request can't be decided again.
    expect((await decideRequest(req('POST', '/x', { decision: 'approve' }), params({ requestId: String(asked.data._id) }))).status).toBe(409);

    // The old winner's code is dead and they no longer see a win; the public results show the new winner.
    await expect(redeemClaimCode({ claimCode: old.claimCode, account: merchant })).rejects.toThrow(/withdrawn/);
    expect((await getEntryStatus({ campaignId: String(campaign._id), customerMobile: old.customerPhone })).wins).toEqual([]);
    const reveal = await getPublicReveal(String(campaign._id));
    expect(reveal.categories.find((c) => c.rank === 1).winners).toHaveLength(1);

    const detail = await json(await adminDetail(req('GET', '/x'), params({ id: String(campaign._id) })));
    expect(detail.data.audit.map((a) => a.action)).toEqual(expect.arrayContaining(['draw_completed', 'winner_status_changed', 'redraw_requested', 'winner_replaced', 'redraw_approved']));
    expect(detail.data.draws[0].audit).toMatchObject({ algorithmVersion: 'csprng-weighted-v2', eligibleEntryCount: 6 });
    expect(detail.data.draws[0]).not.toHaveProperty('randomSeed');
    expect(JSON.stringify(detail.data.winners)).not.toContain(old.claimCode);
  });

  it('needs a reason to decline, and says so when nobody is left to draw', async () => {
    const { draw, merchant } = await finishedDraw(2);
    const old = await LuckyDrawWinner.findOne({ drawId: draw._id, rank: 1 }).lean();
    as(merchant);
    await patchWorkflow(req('PATCH', '/x', { status: 'unreachable' }), params({ winnerId: String(old._id) }));
    const asked = await json(await requestReplacementRoute(req('POST', '/x', { reason: 'No answer' }), params({ winnerId: String(old._id) })));

    as(superAdmin);
    expect((await decideRequest(req('POST', '/x', { decision: 'decline' }), params({ requestId: String(asked.data._id) }))).status).toBe(400);
    // Both customers already won, so there is nobody to draw; the request stays open.
    const tried = await json(await decideRequest(req('POST', '/x', { decision: 'approve' }), params({ requestId: String(asked.data._id) })));
    expect(tried).toMatchObject({ status: 409, error: expect.stringMatching(/No eligible entries are left/) });
    expect((await LuckyDrawRedrawRequest.findById(asked.data._id)).status).toBe('pending');
    const declined = await json(await decideRequest(req('POST', '/x', { decision: 'decline', note: 'Prize will be re-offered next month' }), params({ requestId: String(asked.data._id) })));
    expect(declined.data.request).toMatchObject({ status: 'declined', decisionNote: 'Prize will be re-offered next month' });
  });
});

it('a merchant cannot edit or cancel a suspended draw', async () => {
  const campaign = await createCampaign({ status: 'suspended' });
  const { updateCampaign, cancelCampaign } = require('@/lib/services/luckyDraw/campaignService');
  await expect(updateCampaign(String(campaign.merchantId), String(campaign._id), { name: 'x' })).rejects.toThrow(/suspended/);
  await expect(cancelCampaign(String(campaign.merchantId), String(campaign._id))).rejects.toThrow(/cannot be cancelled/);
  expect((await LuckyDrawCampaign.findById(campaign._id)).status).toBe('suspended');
});
