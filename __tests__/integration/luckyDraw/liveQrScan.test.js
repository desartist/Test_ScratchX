/**
 * The live QR: it changes when a customer scans it, lets one customer in and makes one entry.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: false }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawQrCode from '@/models/luckyDrawQrCodeModel';
import { requireAuth } from '@/lib/auth';
import { ENTRY_AUTH_TTL_MS, LIVE_QR_GRACE_MS, LIVE_QR_IDLE_MS } from '@/lib/luckyDraw/constants';
import { encodeToken, entryAccessToken, liveQrToken } from '@/lib/luckyDraw/tokens';
import { claimQrCode, createQrCode, currentQrCode } from '@/lib/services/luckyDraw/qrCodeService';
import { createEntry } from '@/lib/services/luckyDraw/entryService';
import { requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { GET as liveQr } from '@/app/api/lucky-draws/campaigns/[id]/live-qr/route';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { campaignData, createCampaign, newId, nextPhone } from '../../helpers/luckyDrawFixtures';
import { liveToken, postAs, storeIdOf, verifiedAccess } from '../../helpers/luckyDrawQr';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), LuckyDrawQrCode.init()]));

const json = async (res) => ({ status: res.status, ...(await res.json()) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

async function screen(campaign, { have = '', store = '', merchantId = campaign.merchantId } = {}) {
  requireAuth.mockResolvedValue({ account: { _id: merchantId, role: 'Merchant' }, error: null });
  const query = new URLSearchParams({ ...(have ? { have } : {}), ...(store ? { store } : {}) });
  return json(await liveQr(new Request(`http://localhost/x?${query}`), { params: Promise.resolve({ id: String(campaign._id) }) }));
}
const tokenOf = (shown) => new URL(shown.data.url).searchParams.get('token');
const scan = (campaign, token, options) => verify(postAs('/x', { campaignId: String(campaign._id), token }, options));
const enter = (campaign, { accessToken, cookie }, extra = {}) =>
  participate(postAs('/x', { campaignId: String(campaign._id), accessToken, customerName: 'Asha Verma', customerMobile: nextPhone(), consent: true, ...extra }, { cookie }));

const twoStores = () =>
  createCampaign({
    assignedStores: [...campaignData().assignedStores, { storeId: newId(), storeName: 'Pune Store', city: 'Pune', latitude: 18.52, longitude: 73.85, status: 'active' }],
  });

describe('the store screen', () => {
  it('keeps its code until a customer scans it, then shows a new one', async () => {
    const campaign = await createCampaign();
    const first = await screen(campaign);
    expect(first.data.changed).toBe(true);

    const same = await screen(campaign, { have: first.data.qrCodeId });
    expect(same.data).toEqual({ changed: false, qrCodeId: first.data.qrCodeId, pollMs: expect.any(Number) });

    expect((await scan(campaign, tokenOf(first))).status).toBe(200);
    const next = await screen(campaign, { have: first.data.qrCodeId });
    expect(next.data).toMatchObject({ changed: true, reason: 'scanned' });
    expect(next.data.qrCodeId).not.toBe(first.data.qrCodeId);
    expect((await scan(campaign, tokenOf(next))).status).toBe(200);
  });

  it('shows the same code on two screens at one store, even when they open together', async () => {
    const campaign = await createCampaign();
    const codes = await Promise.all(Array.from({ length: 6 }, () => currentQrCode({ campaignId: campaign._id, storeId: storeIdOf(campaign) })));
    expect(new Set(codes.map((c) => String(c._id))).size).toBe(1);
    expect(await LuckyDrawQrCode.countDocuments({ campaignId: campaign._id })).toBe(1);
  });

  it('gives each store its own code; a scan at one leaves the other alone', async () => {
    const campaign = await twoStores();
    const a = await screen(campaign, { store: storeIdOf(campaign, 0) });
    const b = await screen(campaign, { store: storeIdOf(campaign, 1) });
    expect(a.data.qrCodeId).not.toBe(b.data.qrCodeId);

    const inA = await json(await scan(campaign, tokenOf(a)));
    expect(inA.data.store.storeId).toBe(storeIdOf(campaign, 0));
    expect((await screen(campaign, { store: storeIdOf(campaign, 1), have: b.data.qrCodeId })).data.changed).toBe(false);
  });

  it('renews a code nobody scanned for 10 minutes; the old one works a little longer, then stops', async () => {
    const campaign = await createCampaign();
    const ids = { campaignId: campaign._id, storeId: storeIdOf(campaign) };
    const start = Date.now();
    const old = await currentQrCode({ ...ids, now: new Date(start) });
    expect(String((await currentQrCode({ ...ids, now: new Date(start + LIVE_QR_IDLE_MS - 1000) }))._id)).toBe(String(old._id));

    const renewed = await currentQrCode({ ...ids, now: new Date(start + LIVE_QR_IDLE_MS + 1000) });
    expect(String(renewed._id)).not.toBe(String(old._id));
    expect((await LuckyDrawQrCode.findById(old._id)).status).toBe('replaced');

    const claim = (at) => claimQrCode({ ...ids, qrCodeId: old._id, sessionId: 's1', now: new Date(at) });
    await expect(claim(start + LIVE_QR_IDLE_MS + LIVE_QR_GRACE_MS + 1)).rejects.toMatchObject({ code: 'QR_EXPIRED' });
    await expect(claim(start + LIVE_QR_IDLE_MS + LIVE_QR_GRACE_MS - 1000)).resolves.toMatchObject({ accessUntil: expect.any(Date) });
  });

  it('answers 404 to another merchant', async () => {
    const campaign = await createCampaign();
    expect((await screen(campaign, { merchantId: newId() })).status).toBe(404);
  });
});

describe('scanning', () => {
  it('lets exactly one of several phones scanning at the same moment in', async () => {
    const campaign = await createCampaign();
    const token = tokenOf(await screen(campaign));
    const answers = await Promise.all(Array.from({ length: 5 }, async () => json(await scan(campaign, token))));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
    for (const refused of answers.filter((a) => a.status !== 200)) expect(refused).toMatchObject({ status: 409, code: 'QR_USED' });
  });

  it('lets the same phone refresh, without giving it more time', async () => {
    const campaign = await createCampaign();
    const token = await liveToken(campaign);
    const first = await scan(campaign, token);
    const cookie = cookieOf(first);
    const { data } = await json(first);
    const again = await json(await scan(campaign, token, { cookie }));
    expect(again.status).toBe(200);
    expect(again.data.expiresAt).toBe(data.expiresAt);
    expect(await json(await scan(campaign, token))).toMatchObject({ status: 409, code: 'QR_USED' });
  });

  it('refuses the same phone once its 20 minutes are over', async () => {
    const campaign = await createCampaign();
    const ids = { campaignId: campaign._id, storeId: storeIdOf(campaign) };
    const code = await createQrCode(ids);
    const now = Date.now();
    await claimQrCode({ ...ids, qrCodeId: code._id, sessionId: 's1', now: new Date(now) });
    await expect(claimQrCode({ ...ids, qrCodeId: code._id, sessionId: 's1', now: new Date(now + ENTRY_AUTH_TTL_MS) })).rejects.toMatchObject({ code: 'QR_USED' });
  });

  it('does not use the code up when the draw or the store is not taking entries', async () => {
    const campaign = await createCampaign();
    const token = tokenOf(await screen(campaign));
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'paused' } });
    expect(await json(await scan(campaign, token))).toMatchObject({ code: 'NOT_OPEN' });
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'active', 'assignedStores.0.status': 'inactive' } });
    expect(await json(await scan(campaign, token))).toMatchObject({ code: 'STORE_INACTIVE' });
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { 'assignedStores.0.status': 'active' } });
    expect((await scan(campaign, token)).status).toBe(200);
  });

  it('refuses an unknown code and an earlier 30-second code', async () => {
    const campaign = await twoStores();
    for (const token of [
      liveQrToken(newId()),
      encodeToken({ k: 'd', c: String(campaign._id), s: storeIdOf(campaign), p: Math.floor(Date.now() / 30000), n: 'x' }),
    ]) {
      expect(await json(await scan(campaign, token))).toMatchObject({ status: 400, code: 'QR_EXPIRED' });
    }
  });

  it('asks a customer who scanned before codes were saved to scan again', () => {
    const campaignId = newId();
    const { token } = entryAccessToken({ campaignId, storeId: newId(), mode: 'dynamic_qr', sessionId: 's1' });
    expect(() => requireEntryAccess(token, 's1', campaignId)).toThrow(expect.objectContaining({ code: 'SCAN_AGAIN' }));
  });
});

describe('one entry per code', () => {
  it('lets a customer finish after the screen has moved on, and links the entry to the code', async () => {
    const campaign = await createCampaign();
    const first = await screen(campaign);
    const access = await verifiedAccess(campaign, { token: tokenOf(first) });
    const second = await screen(campaign, { have: first.data.qrCodeId });
    const other = await verifiedAccess(campaign, { token: tokenOf(second) });

    expect((await enter(campaign, other)).status).toBe(201);
    expect((await enter(campaign, access)).status).toBe(201);
    const entry = await LuckyDrawEntry.findOne({ campaignId: campaign._id, qrCodeId: first.data.qrCodeId }).lean();
    expect(entry).toMatchObject({ verificationMode: 'dynamic_qr' });
    expect((await LuckyDrawQrCode.findById(first.data.qrCodeId)).status).toBe('used');
  });

  it('makes one entry from two submits at once, for different numbers, even with two access tokens', async () => {
    const campaign = await createCampaign();
    const token = await liveToken(campaign);
    const access = await verifiedAccess(campaign, { token });
    const refreshed = await json(await scan(campaign, token, { cookie: access.cookie }));
    const answers = await Promise.all([enter(campaign, access), enter(campaign, { accessToken: refreshed.data.accessToken, cookie: access.cookie })]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 401]);
    expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(1);
    // And the code can't be opened again afterwards.
    expect(await json(await scan(campaign, token, { cookie: access.cookie }))).toMatchObject({ code: 'QR_USED' });
  });

  it('gives the code back when the entry could not be saved, so the customer can try again', async () => {
    const campaign = await createCampaign({ requireLocation: true });
    const access = await verifiedAccess(campaign);
    expect((await enter(campaign, access, { latitude: 28.6, longitude: 77.2 })).status).toBe(400);
    expect((await enter(campaign, access, { latitude: 19.076, longitude: 72.8777 })).status).toBe(201);
    expect((await enter(campaign, access, { latitude: 19.076, longitude: 72.8777 })).status).toBe(401);
  });

  it('is also enforced by the database', async () => {
    const campaign = await createCampaign();
    const qrCodeId = newId();
    const add = () =>
      createEntry({ campaignId: campaign._id, storeId: storeIdOf(campaign), customerName: 'Asha', customerMobile: nextPhone(), consent: true, source: 'qr', qrCodeId });
    await add();
    await expect(add()).rejects.toMatchObject({ code: 'QR_USED', statusCode: 409 });
    // Entries without a code (older ones) never collide.
    for (let i = 0; i < 2; i += 1) {
      await createEntry({ campaignId: campaign._id, storeId: storeIdOf(campaign), customerName: 'Asha', customerMobile: nextPhone(), consent: true, source: 'qr' });
    }
  });
});
