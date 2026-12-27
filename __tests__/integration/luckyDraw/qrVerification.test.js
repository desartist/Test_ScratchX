jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import { requireAuth } from '@/lib/auth';
import { sendEmail, sendSms } from '@/lib/services/luckyDraw/notifier';
import { LIVE_QR_GRACE_MS, LIVE_QR_IDLE_MS, RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { decodeToken, encodeToken, entryAccessToken, liveQrToken, readQrToken } from '@/lib/luckyDraw/tokens';
import { enforce, hit } from '@/lib/rateLimit';
import { createQrCode } from '@/lib/services/luckyDraw/qrCodeService';
import { runDraw } from '@/lib/services/luckyDraw/drawService';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { POST as sendOtp } from '@/app/api/customer/lucky-draw/otp/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { GET as liveQr } from '@/app/api/lucky-draws/campaigns/[id]/live-qr/route';
import { GET as staffDraws } from '@/app/api/lucky-draws/staff/draws/route';
import { messages } from '@/lib/services/luckyDraw/notifier';
import { campaignData, createCampaign, createEntry, createOpenDraw, newId, DAY } from '../../helpers/luckyDrawFixtures';
import { liveToken, nextIp, postAs, printedToken, storeIdOf, verifiedAccess } from '../../helpers/luckyDrawQr';

beforeAll(async () => {
  await Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), RateLimitBucket.init()]);
});
beforeEach(() => {
  sendSms.mockClear();
  sendEmail.mockClear();
  requireAuth.mockReset();
});

const params = (value) => ({ params: Promise.resolve(value) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const verifyBody = async (campaign, extra = {}) => ({ campaignId: String(campaign._id), token: extra.token || (await liveToken(campaign)), ...extra });
const as = (account) => requireAuth.mockResolvedValue({ account, error: null });
const twoStoreCampaign = (overrides = {}) =>
  createCampaign({
    assignedStores: [
      ...campaignData().assignedStores,
      { storeId: newId(), storeName: 'Pune Store', city: 'Pune', latitude: 18.52, longitude: 73.85, status: 'active' },
    ],
    ...overrides,
  });

/** The 6-digit code from the last SMS the (mocked) provider was asked to send. */
/** The 6-digit code from the last verification email the (mocked) mailer was asked to send. */
const lastEmailCode = () => sendEmail.mock.calls.filter((c) => c[1] === 'luckyDrawOtp').at(-1)[2].code;
const codeEmails = () => sendEmail.mock.calls.filter((c) => c[1] === 'luckyDrawOtp');

describe('signed tokens', () => {
  it('reads live tokens, and refuses tampered ones', () => {
    const qrCodeId = String(newId());
    const token = liveQrToken(qrCodeId);
    expect(readQrToken(token)).toEqual({ qrCodeId });
    // Another code's id with this signature, and a cut signature.
    expect(readQrToken(token.replace(qrCodeId, String(newId()))).error).toBeTruthy();
    expect(readQrToken(token.slice(0, -1)).error).toBeTruthy();

    expect(readQrToken('garbage')).toMatchObject({ code: 'QR_INVALID' });
    expect(readQrToken(undefined)).toMatchObject({ code: 'QR_INVALID' });
    expect(decodeToken(`${token}.extra`)).toBeNull();
  });

  it('knows an old printed QR and an old 30 s live code, but only genuine ones', () => {
    const body = { c: String(newId()), s: String(newId()) };
    const printed = encodeToken({ k: 'p', ...body });
    expect(readQrToken(printed)).toMatchObject({ code: 'QR_PRINTED' });
    expect(readQrToken(encodeToken({ k: 'd', ...body, p: 1, n: 'x' }))).toMatchObject({ code: 'QR_EXPIRED' });

    const forged = Buffer.from(JSON.stringify({ k: 'p', ...body, s: String(newId()) })).toString('base64url');
    expect(readQrToken(`${forged}.${printed.split('.')[1]}`)).toMatchObject({ code: 'QR_INVALID' });
  });

  it('never puts a random seed or secret into a token', () => {
    const payload = decodeToken(encodeToken({ k: 'p', c: 'a', s: 'b' }));
    expect(payload).toEqual({ k: 'p', c: 'a', s: 'b' });
  });
});

describe('POST /api/customer/lucky-draw/verify: live QR', () => {
  it('accepts a current live QR, sets the session cookie and returns the store', async () => {
    const campaign = await createCampaign();
    const res = await verify(postAs('/x', await verifyBody(campaign)));
    const body = await json(res);
    expect(body.status).toBe(200);
    expect(body.data).toMatchObject({ mode: 'dynamic_qr', store: { storeId: storeIdOf(campaign), storeName: 'Main Store', city: 'Mumbai' } });
    expect(body.data.accessToken).toBeTruthy();
    expect(res.headers.get('set-cookie')).toMatch(/^ld_sid=[a-f0-9]{48}; Path=\/api\/customer\/lucky-draw; HttpOnly; SameSite=Lax/);
  });

  it('refuses an expired live code, and keeps refusing it', async () => {
    const campaign = await createCampaign();
    const old = await liveToken(campaign, 0, Date.now() - LIVE_QR_IDLE_MS - LIVE_QR_GRACE_MS - 1000);
    for (let i = 0; i < 2; i += 1) {
      const body = await json(await verify(postAs('/x', await verifyBody(campaign, { token: old }))));
      expect(body).toMatchObject({ status: 400, code: 'QR_EXPIRED' });
    }
  });

  it('refuses a QR for another campaign, an unassigned store and an inactive store', async () => {
    const campaign = await createCampaign();
    const other = await createCampaign();
    expect(await json(await verify(postAs('/x', await verifyBody(campaign, { token: await liveToken(other) }))))).toMatchObject({ status: 400, code: 'QR_INVALID' });

    const unassigned = liveQrToken((await createQrCode({ campaignId: campaign._id, storeId: newId(), source: 'demo' }))._id);
    expect(await json(await verify(postAs('/x', await verifyBody(campaign, { token: unassigned }))))).toMatchObject({ status: 400, code: 'WRONG_STORE' });

    await Account.db.collection('stores').updateOne({ _id: campaign.assignedStores[0].storeId }, { $set: { status: 'inactive' } });
    expect(await json(await verify(postAs('/x', await verifyBody(campaign))))).toMatchObject({ status: 409, code: 'STORE_INACTIVE' });
  });

  it('refuses a store that belongs to another merchant even if the snapshot lists it', async () => {
    const campaign = await createCampaign();
    await Account.db.collection('stores').updateOne({ _id: campaign.assignedStores[0].storeId }, { $set: { merchant_id: newId() } });
    expect((await verify(postAs('/x', await verifyBody(campaign)))).status).toBe(409);
  });

  it('refuses inactive, unstarted and ended campaigns', async () => {
    for (const [patch, code] of [
      [{ status: 'paused' }, 'NOT_OPEN'],
      [{ startDate: new Date(Date.now() + DAY), endDate: new Date(Date.now() + 5 * DAY) }, 'NOT_STARTED'],
      [{ startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - DAY) }, 'ENDED'],
    ]) {
      const campaign = await createCampaign(patch);
      expect(await json(await verify(postAs('/x', await verifyBody(campaign))))).toMatchObject({ status: 409, code });
    }
  });

  it('rate-limits checks per IP', async () => {
    const campaign = await createCampaign();
    const ip = nextIp();
    for (let i = 0; i < RATE_LIMITS.verifyPerIp[0] - 1; i += 1) await hit(`ld:verify:ip:${ip}`, RATE_LIMITS.verifyPerIp[1]);
    expect((await verify(postAs('/x', await verifyBody(campaign), { ip }))).status).toBe(200);
    const blocked = await verify(postAs('/x', await verifyBody(campaign), { ip }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });
});

describe('old printed QR', () => {
  it('tells the customer to scan the live QR, with or without a staff code, and counts no scan', async () => {
    const campaign = await createCampaign();
    const token = printedToken(campaign);
    for (const extra of [{}, { staffOtp: '123456' }]) {
      const res = await verify(postAs('/x', await verifyBody(campaign, { token, ...extra })));
      expect(await json(res)).toMatchObject({ status: 400, code: 'QR_PRINTED', error: expect.stringMatching(/live QR code on the store screen/) });
    }
  });

  it('refuses access given by a printed QR just before it was removed', async () => {
    const campaign = await createCampaign();
    const sessionId = 'a'.repeat(48);
    const { token } = entryAccessToken({ campaignId: campaign._id, storeId: storeIdOf(campaign), mode: 'staff_otp', sessionId });
    const res = await sendOtp(
      postAs('/x', { campaignId: String(campaign._id), accessToken: token, customerMobile: '9876543210', customerEmail: 'asha@example.com' }, { cookie: `ld_sid=${sessionId}` }),
    );
    expect(await json(res)).toMatchObject({ status: 401, code: 'SCAN_AGAIN' });
    expect(codeEmails()).toHaveLength(0);
  });
});

describe('who may show the live QR', () => {
  const screen = (campaign, account, storeId) => {
    as(account);
    return liveQr(new Request(`http://localhost/x${storeId ? `?store=${storeId}` : ''}`), params({ id: String(campaign._id) })).then(json);
  };

  it('gives store staff their own store only; other merchants get 404', async () => {
    const campaign = await twoStoreCampaign();
    await Account.collection.insertOne({ _id: campaign.merchantId, role: 'Merchant', email: `m${campaign.merchantId}@t.test` });
    const staffId = newId();
    const staff = { _id: staffId, role: 'Store_Staff', email: `s${staffId}@t.test`, parentId: campaign.merchantId, storeId: campaign.assignedStores[1].storeId };
    await Account.collection.insertOne(staff);
    expect(await screen(campaign, staff, storeIdOf(campaign, 0))).toMatchObject({ status: 200, data: { storeId: storeIdOf(campaign, 1), storeName: 'Pune Store' } });

    const strangerId = newId();
    const stranger = { _id: strangerId, role: 'Merchant', email: `x${strangerId}@t.test` };
    await Account.collection.insertOne(stranger);
    expect((await screen(campaign, stranger)).status).toBe(404);

    // A merchant with two stores must say which.
    expect((await screen(campaign, { _id: campaign.merchantId, role: 'Merchant' })).status).toBe(400);
  });

  it('shows no code while entries are paused', async () => {
    const campaign = await createCampaign({ status: 'paused' });
    expect((await screen(campaign, { _id: campaign.merchantId, role: 'Merchant' })).status).toBe(409);
  });
});

describe('GET live-qr (store screen)', () => {
  it('returns a live code for the store that verify accepts', async () => {
    const campaign = await createCampaign();
    as({ _id: campaign.merchantId, role: 'Merchant' });
    const res = await liveQr(new Request(`http://localhost/api/lucky-draws/campaigns/${campaign._id}/live-qr`), params({ id: String(campaign._id) }));
    const body = await json(res);
    expect(body.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(body.data.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(body.data.poster).toMatchObject({ grandPrize: expect.any(String), totalWinners: expect.any(Number), totalValue: expect.any(Number), codeChannel: 'email' });
    expect(new Date(body.data.poster.drawDate).getTime()).toBeGreaterThan(0);
    expect(body.data).toMatchObject({ changed: true, reason: null, pollMs: expect.any(Number), qrCodeId: expect.any(String) });
    const token = new URL(body.data.url).searchParams.get('token');
    expect(readQrToken(token)).toEqual({ qrCodeId: body.data.qrCodeId });
    expect((await verify(postAs('/x', await verifyBody(campaign, { token })))).status).toBe(200);
  });

  it('answers 403 to roles that cannot take entries', async () => {
    const campaign = await createCampaign();
    as({ _id: newId(), role: 'Distributor' });
    const res = await liveQr(new Request('http://localhost/x'), params({ id: String(campaign._id) }));
    expect(res.status).toBe(403);
  });
});

describe('counter entries are off', () => {
  it('refuses a dashboard entry: customers enter by QR', async () => {
    const campaign = await createCampaign({ drawType: 'physical' });
    as({ _id: campaign.merchantId, role: 'Merchant' });
    const { POST: addEntry } = require('@/app/api/lucky-draws/campaigns/[id]/entries/route');
    const res = await addEntry(postAs('/x', { customerName: 'Asha', customerMobile: '9876543210', billAmount: 100, consent: true }), params({ id: String(campaign._id) }));
    expect(res.status).toBe(404);
    expect(await LuckyDrawEntry.countDocuments()).toBe(0);
  });

  it('lets a customer enter a physical draw by QR', async () => {
    const campaign = await createCampaign({ drawType: 'physical' });
    expect((await verify(postAs('/x', await verifyBody(campaign)))).status).toBe(200);
  });
});

describe('GET staff/draws?purpose=qr (QR desk list)', () => {
  it('lists every open draw for the QR page, and no counter list while counter entries are off', async () => {
    const merchantId = newId();
    const digital = await createCampaign({ merchantId, drawType: 'digital', name: 'QR only' });
    await createCampaign({ merchantId, drawType: 'physical', name: 'Counter only' });
    const live = await createCampaign({ merchantId, drawType: 'live_online', name: 'Both' });
    as({ _id: merchantId, role: 'Merchant' });

    // Every draw type takes QR entries now.
    const qr = await json(await staffDraws(new Request('http://localhost/api/lucky-draws/staff/draws?purpose=qr')));
    expect(qr.data.map((d) => d.name).sort()).toEqual(['Both', 'Counter only', 'QR only']);
    expect(qr.data.find((d) => String(d._id) === String(digital._id)).stores).toHaveLength(1);

    // Counter entries are off, so there is no counter draw list.
    const entries = await json(await staffDraws(new Request('http://localhost/api/lucky-draws/staff/draws')));
    expect(entries.data).toEqual([]);
    expect(String(live._id)).toBeTruthy();
  });
});

describe('customer verification code (by email)', () => {
  const entry = (campaign, extra = {}) => ({
    campaignId: String(campaign._id),
    customerName: 'Asha Verma',
    customerMobile: '9876543210',
    customerEmail: 'asha@example.com',
    consent: true,
    ...extra,
  });

  async function startEntry(campaign) {
    const access = await verifiedAccess(campaign);
    const send = (extra = {}) =>
      sendOtp(postAs('/x', { campaignId: String(campaign._id), accessToken: access.accessToken, customerMobile: '9876543210', customerEmail: 'asha@example.com', ...extra }, { cookie: access.cookie }));
    const submit = (extra = {}) => participate(postAs('/x', { ...entry(campaign), accessToken: access.accessToken, ...extra }, { cookie: access.cookie }));
    return { ...access, send, submit };
  }

  it('emails the code (never by SMS, never returned or stored in clear) and saves a verified entry with it', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);

    const sent = await json(await flow.send());
    expect(sent).toMatchObject({ status: 200, data: { sentTo: 'as***@example.com', expiresInSeconds: 300, resendInSeconds: 60 } });
    expect(codeEmails()).toHaveLength(1);
    expect(codeEmails()[0][0]).toBe('asha@example.com');
    expect(sendSms).not.toHaveBeenCalled();
    const code = lastEmailCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(sent)).not.toContain(code);
    expect(JSON.stringify(await LuckyDrawOtp.find({ kind: 'email' }).lean())).not.toContain(code);

    expect(await json(await flow.submit())).toMatchObject({ status: 400, code: 'OTP_INVALID' });
    const done = await json(await flow.submit({ otp: code }));
    expect(done.status).toBe(201);
    const saved = await LuckyDrawEntry.findOne({ campaignId: campaign._id }).lean();
    expect(saved).toMatchObject({ emailVerified: true, verificationMode: 'dynamic_qr', status: 'eligible', customerEmail: 'asha@example.com' });
  });

  it('needs an email to send the code to', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    expect(await json(await flow.send({ customerEmail: '' }))).toMatchObject({ status: 400, error: expect.stringMatching(/email/) });
    expect(await json(await flow.send({ customerEmail: 'asha@' }))).toMatchObject({ status: 400 });
    expect(codeEmails()).toHaveLength(0);
  });

  it('only accepts the code with the email it was sent to', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    await flow.send();
    const code = lastEmailCode();
    expect(await json(await flow.submit({ otp: code, customerEmail: 'someone@else.com' }))).toMatchObject({ status: 400, code: 'OTP_EXPIRED' });
    expect((await flow.submit({ otp: code })).status).toBe(201);
  });

  it('confirms the entry by SMS with the LD entry id', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    await flow.send();
    const done = await json(await flow.submit({ otp: lastEmailCode() }));
    expect(sendSms.mock.calls.at(-1)[1]).toContain(`Your entry ID is ${done.data.entryCode}`);
    expect(messages.entryConfirmation).toBeDefined();
  });

  it('counts wrong codes and locks the code after 5', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    await flow.send();
    const code = lastEmailCode();
    const wrong = code === '123456' ? '654321' : '123456';
    const first = await json(await flow.submit({ otp: wrong }));
    expect(first.error).toMatch(/4 tries left/);
    for (let i = 0; i < 4; i += 1) await flow.submit({ otp: wrong });
    expect(await json(await flow.submit({ otp: code }))).toMatchObject({ status: 400, code: 'OTP_EXPIRED' });
    expect(await LuckyDrawEntry.countDocuments()).toBe(0);
  });

  it('refuses an expired code', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    await flow.send();
    const code = lastEmailCode();
    await LuckyDrawOtp.updateOne({ kind: 'email' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await json(await flow.submit({ otp: code }))).toMatchObject({ status: 400, code: 'OTP_EXPIRED' });
  });

  it('lets a busy store on one Wi-Fi enter: 25 customers from the same IP address', async () => {
    const campaign = await createCampaign();
    const ip = nextIp();
    for (let i = 0; i < 25; i += 1) {
      const access = await verifiedAccess(campaign, { ip });
      const who = { customerMobile: `98765400${String(i).padStart(2, '0')}`, customerEmail: `c${i}@example.com` };
      const sent = await sendOtp(postAs('/x', { campaignId: String(campaign._id), accessToken: access.accessToken, ...who }, { cookie: access.cookie, ip }));
      expect(sent.status).toBe(200);
      const done = await participate(postAs('/x', { ...entry(campaign), ...who, accessToken: access.accessToken, otp: lastEmailCode() }, { cookie: access.cookie, ip }));
      expect(done.status).toBe(201);
    }
    expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(25);
  });

  it('sends at most 5 codes for one scan, even to different numbers from different networks', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    const to = (i) => ({ customerMobile: `987654010${i}`, customerEmail: `n${i}@example.com` });
    for (let i = 0; i < 5; i += 1) expect((await flow.send(to(i))).status).toBe(200);
    expect((await flow.send(to(5))).status).toBe(429);
    expect(codeEmails()).toHaveLength(5);

    // The next customer has their own scan, so they are not affected.
    const next = await startEntry(campaign);
    expect((await next.send(to(6))).status).toBe(200);
  });

  it('allows one resend a minute', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    expect((await flow.send()).status).toBe(200);
    const again = await flow.send();
    expect(again.status).toBe(429);
    expect(codeEmails()).toHaveLength(1);
  });

  it('fails clearly if the email cannot be sent, and keeps no usable code', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    sendEmail.mockResolvedValueOnce({ success: false, error: 'SMTP down' });
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    expect((await flow.send()).status).toBe(500);
    expect(await LuckyDrawOtp.countDocuments({ kind: 'email' })).toBe(0);
    errors.mockRestore();
  });

  it('says ALREADY_REGISTERED before sending anything', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign);
    await createEntry(campaign, draw, { customerPhone: '9876543210' });
    const flow = await startEntry(campaign);
    expect(await json(await flow.send())).toMatchObject({ status: 409, code: 'ALREADY_REGISTERED' });
    expect(codeEmails()).toHaveLength(0);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it('needs the QR check first', async () => {
    const campaign = await createCampaign();
    const res = await sendOtp(postAs('/x', { campaignId: String(campaign._id), customerMobile: '9876543210', customerEmail: 'asha@example.com' }));
    expect(await json(res)).toMatchObject({ status: 401, code: 'SCAN_AGAIN' });
    expect(codeEmails()).toHaveLength(0);
  });

  it('does not spend the code when the form has a mistake', async () => {
    const campaign = await createCampaign();
    const flow = await startEntry(campaign);
    await flow.send();
    const code = lastEmailCode();
    expect((await flow.submit({ otp: code, consent: false })).status).toBe(400);
    expect((await flow.submit({ otp: code })).status).toBe(201);
  });
});

describe('rate limiting', () => {
  it('allows the limit, then answers 429 with a retry time', async () => {
    for (let i = 0; i < 3; i += 1) await enforce('test:key', [3, 60 * 1000]);
    await expect(enforce('test:key', [3, 60 * 1000])).rejects.toMatchObject({ statusCode: 429, retryAfterSeconds: expect.any(Number) });
    await expect(enforce('test:other', [3, 60 * 1000])).resolves.toBe(1);
  });
});

describe('the draw only picks eligible entries', () => {
  it('never picks a disqualified entry', async () => {
    const campaign = await createCampaign({ startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() - DAY) });
    const draw = await createOpenDraw(campaign);
    const good = await createEntry(campaign, draw);
    for (let i = 0; i < 6; i += 1) await createEntry(campaign, draw, { status: 'disqualified' });

    await runDraw(String(draw._id), { source: 'manual' });
    const winners = await LuckyDrawWinner.find({ drawId: draw._id }).lean();
    expect(winners).toHaveLength(1);
    expect(String(winners[0].entryId)).toBe(String(good._id));
  });
});
