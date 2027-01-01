/**
 * The whole journey through the real routes: a retailer starts a draw, its QR shows on the dashboard,
 * a customer scans and enters, the store screen moves on with it, and switching draws switches the QR.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: false }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/subscriptionAccessGuard', () => ({ checkPlanAccess: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawQrCode from '@/models/luckyDrawQrCodeModel';
import { requireAuth } from '@/lib/auth';
import { checkPlanAccess } from '@/lib/subscriptionAccessGuard';
import { GET as activeDraw } from '@/app/api/lucky-draws/active/route';
import { GET as liveQr } from '@/app/api/lucky-draws/campaigns/[id]/live-qr/route';
import { PATCH as setStatus } from '@/app/api/lucky-draws/campaigns/[id]/status/route';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { createCampaign, newId, nextPhone } from '../../helpers/luckyDrawFixtures';
import { postAs } from '../../helpers/luckyDrawQr';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawCampaign.init(), LuckyDrawEntry.init(), LuckyDrawQrCode.init()]));

const json = async (res) => ({ status: res.status, ...(await res.json()) });
const params = (id) => ({ params: Promise.resolve({ id }) });
const card = async () => (await json(await activeDraw())).data;
const start = async (c, body = {}) => json(await setStatus(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ status: 'active', ...body }) }), params(String(c._id))));
const show = async ({ id, stores: [{ storeId }] }, have = '') => json(await liveQr(new Request(`http://localhost/x?${new URLSearchParams({ store: storeId, have })}`), params(id)));

it('start → QR on the dashboard → scan → entry → new QR → switch draws', async () => {
  const merchantId = newId();
  requireAuth.mockResolvedValue({ account: { _id: merchantId, role: 'Merchant' }, error: null });
  checkPlanAccess.mockResolvedValue({ allowed: true, plan: { limits: { maxLuckyDrawCampaigns: 3 } } });
  const welcome = await createCampaign({ merchantId, name: '2027 Welcome Offer', status: 'paused' });
  const diwali = await createCampaign({ merchantId, name: 'Diwali Draw', status: 'paused' });

  expect(await start(welcome)).toMatchObject({ status: 200 });
  const shown = await card();
  expect(shown).toMatchObject({ state: 'open', draw: { id: String(welcome._id), name: '2027 Welcome Offer' } });

  // The dashboard and the store's full screen show the same code.
  const onDashboard = await show(shown.draw);
  expect((await show(shown.draw)).data.qrCodeId).toBe(onDashboard.data.qrCodeId);

  // A customer scans it and enters.
  const token = new URL(onDashboard.data.url).searchParams.get('token');
  const scanned = await verify(postAs('/x', { campaignId: shown.draw.id, token }));
  const cookie = scanned.headers.get('set-cookie').split(';')[0];
  const { accessToken } = (await scanned.json()).data;
  const entry = await json(await participate(postAs('/x', { campaignId: shown.draw.id, accessToken, customerName: 'Asha Verma', customerMobile: nextPhone(), consent: true }, { cookie })));
  expect(entry.status).toBe(201);

  // Both screens move on to the same new code.
  const next = await show(shown.draw, onDashboard.data.qrCodeId);
  expect(next.data).toMatchObject({ changed: true, reason: 'scanned' });
  expect((await show(shown.draw, onDashboard.data.qrCodeId)).data.qrCodeId).toBe(next.data.qrCodeId);

  // Another draw: refused, then switched. The dashboard follows, and the old QR no longer lets anyone in.
  expect(await start(diwali)).toMatchObject({ status: 409, code: 'ANOTHER_DRAW_ACTIVE', details: { activeDraw: { name: '2027 Welcome Offer' } } });
  expect(await start(diwali, { pauseCurrent: true })).toMatchObject({ status: 200 });
  expect(await card()).toMatchObject({ state: 'open', more: 0, draw: { name: 'Diwali Draw' } });
  expect(await show(shown.draw, next.data.qrCodeId)).toMatchObject({ status: 409, code: 'NOT_OPEN' });
  const oldToken = new URL(next.data.url).searchParams.get('token');
  expect(await json(await verify(postAs('/x', { campaignId: shown.draw.id, token: oldToken })))).toMatchObject({ status: 409, code: 'NOT_OPEN' });
  expect(await LuckyDrawEntry.countDocuments({ campaignId: welcome._id })).toBe(1);
});
