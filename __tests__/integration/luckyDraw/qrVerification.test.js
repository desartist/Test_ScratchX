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
import { DYNAMIC_QR_GRACE_MS, DYNAMIC_QR_PERIOD_MS } from '@/lib/luckyDraw/constants';
import { decodeToken, dynamicQrToken, encodeToken, printedQrToken, readQrToken } from '@/lib/luckyDraw/tokens';
import { enforce } from '@/lib/rateLimit';
import { runDraw } from '@/lib/services/luckyDraw/drawService';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { POST as sendOtp } from '@/app/api/customer/lucky-draw/otp/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { POST as issueStoreOtp } from '@/app/api/lucky-draws/campaigns/[id]/store-otp/route';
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
const verifyBody = (campaign, extra = {}) => ({ campaignId: String(campaign._id), token: liveToken(campaign), ...extra });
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
  it('reads printed and live tokens, and refuses tampered ones', () => {
    const campaignId = String(newId());
    const storeId = String(newId());
    expect(readQrToken(printedQrToken(campaignId, storeId))).toEqual({ kind: 'printed', campaignId, storeId });

    const { token } = dynamicQrToken(campaignId, storeId);
    expect(readQrToken(token)).toEqual({ kind: 'dynamic', campaignId, storeId });

    // Change the store inside the payload but keep the old signature.
    const [, signature] = printedQrToken(campaignId, storeId).split('.');
    const forgedBody = Buffer.from(JSON.stringify({ k: 'p', c: campaignId, s: String(newId()) })).toString('base64url');
    expect(readQrToken(`${forgedBody}.${signature}`).error).toBeTruthy();
    expect(readQrToken('garbage').error).toBeTruthy();
    expect(readQrToken(undefined).error).toBeTruthy();
    expect(decodeToken(`${token}.extra`)).toBeNull();
  });

  it('expires a live token after its 30 s period plus grace, and refuses one from the future', () => {
    const now = Date.now();
    const { token } = dynamicQrToken(newId(), newId(), now);
    expect(readQrToken(token, now + DYNAMIC_QR_PERIOD_MS).kind).toBe('dynamic');
    expect(readQrToken(token, now + DYNAMIC_QR_PERIOD_MS + DYNAMIC_QR_GRACE_MS + 1000)).toMatchObject({ expired: true });
    expect(readQrToken(token, now - 60 * 1000).error).toBeTruthy();
  });

  it('never puts a random seed or secret into a token', () => {
    const payload = decodeToken(encodeToken({ k: 'p', c: 'a', s: 'b' }));
    expect(payload).toEqual({ k: 'p', c: 'a', s: 'b' });
  });
});

describe('POST /api/customer/lucky-draw/verify: live QR', () => {
  it('accepts a current live QR, sets the session cookie and returns the store', async () => {
    const campaign = await createCampaign();
    const res = await verify(postAs('/x', verifyBody(campaign)));
    const body = await json(res);
    expect(body.status).toBe(200);
    expect(body.data).toMatchObject({ mode: 'dynamic_qr', store: { storeId: storeIdOf(campaign), storeName: 'Main Store', city: 'Mumbai' } });
    expect(body.data.accessToken).toBeTruthy();
    expect(res.headers.get('set-cookie')).toMatch(/^ld_sid=[a-f0-9]{48}; Path=\/api\/customer\/lucky-draw; HttpOnly; SameSite=Lax/);
  });

  it('lets many customers scan the same live code', async () => {
    const campaign = await createCampaign();
    const token = liveToken(campaign);
    for (let i = 0; i < 4; i += 1) {
      expect((await verify(postAs('/x', verifyBody(campaign, { token })))).status).toBe(200);
    }
  });

  it('refuses an expired live code, and keeps refusing it', async () => {
    const campaign = await createCampaign();
    const old = liveToken(campaign, 0, Date.now() - 2 * (DYNAMIC_QR_PERIOD_MS + DYNAMIC_QR_GRACE_MS));
    for (let i = 0; i < 2; i += 1) {
      const body = await json(await verify(postAs('/x', verifyBody(campaign, { token: old }))));
      expect(body).toMatchObject({ status: 400, code: 'QR_EXPIRED' });
    }
  });

  it('refuses a QR for another campaign, an unassigned store and an inactive store', async () => {
    const campaign = await createCampaign();
    const other = await createCampaign();
    expect(await json(await verify(postAs('/x', verifyBody(campaign, { token: liveToken(other) }))))).toMatchObject({ status: 400, code: 'QR_INVALID' });

    const unassigned = dynamicQrToken(campaign._id, newId()).token;
    expect(await json(await verify(postAs('/x', verifyBody(campaign, { token: unassigned }))))).toMatchObject({ status: 400, code: 'WRONG_STORE' });

    await Account.db.collection('stores').updateOne({ _id: campaign.assignedStores[0].storeId }, { $set: { status: 'inactive' } });
    expect(await json(await verify(postAs('/x', verifyBody(campaign))))).toMatchObject({ status: 409, code: 'STORE_INACTIVE' });
  });

  it('refuses a store that belongs to another merchant even if the snapshot lists it', async () => {
    const campaign = await createCampaign();
    await Account.db.collection('stores').updateOne({ _id: campaign.assignedStores[0].storeId }, { $set: { merchant_id: newId() } });
    expect((await verify(postAs('/x', verifyBody(campaign)))).status).toBe(409);
  });

  it('refuses inactive, unstarted and ended campaigns', async () => {
    for (const [patch, code] of [
      [{ status: 'paused' }, 'NOT_OPEN'],
      [{ startDate: new Date(Date.now() + DAY), endDate: new Date(Date.now() + 5 * DAY) }, 'NOT_STARTED'],
      [{ startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - DAY) }, 'ENDED'],
    ]) {
      const campaign = await createCampaign(patch);
      expect(await json(await verify(postAs('/x', verifyBody(campaign))))).toMatchObject({ status: 409, code });
    }
  });

  it('rate-limits checks per IP', async () => {
    const campaign = await createCampaign();
    const ip = nextIp();
    for (let i = 0; i < 30; i += 1) await verify(postAs('/x', verifyBody(campaign), { ip }));
    const blocked = await verify(postAs('/x', verifyBody(campaign), { ip }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });
});

describe('printed QR + staff OTP', () => {
  async function staffCode(campaign, account, storeId) {
    as(account);
    const res = await issueStoreOtp(postAs('/x', storeId ? { storeId } : {}), params({ id: String(campaign._id) }));
    return json(res);
  }
  const merchantOf = (campaign) => ({ _id: campaign.merchantId, role: 'Merchant' });

  it('needs a staff code; a good code works once, then is used up', async () => {
    const campaign = await createCampaign();
    const token = printedToken(campaign);

    expect(await json(await verify(postAs('/x', verifyBody(campaign, { token }))))).toMatchObject({ status: 400, code: 'STAFF_OTP_REQUIRED' });

    const issued = await staffCode(campaign, merchantOf(campaign));
    expect(issued.status).toBe(201);
    expect(issued.data.code).toMatch(/^\d{6}$/);
    expect(new Date(issued.data.expiresAt) - Date.now()).toBeLessThanOrEqual(60 * 1000);

    const ok = await json(await verify(postAs('/x', verifyBody(campaign, { token, staffOtp: issued.data.code }))));
    expect(ok).toMatchObject({ status: 200, data: { mode: 'staff_otp' } });

    const reuse = await json(await verify(postAs('/x', verifyBody(campaign, { token, staffOtp: issued.data.code }))));
    expect(reuse).toMatchObject({ status: 400, code: 'STAFF_OTP_INVALID' });
  });

  it('stores only a hash of the staff code', async () => {
    const campaign = await createCampaign();
    const issued = await staffCode(campaign, merchantOf(campaign));
    const doc = await LuckyDrawOtp.findOne({ kind: 'store' }).lean();
    expect(JSON.stringify(doc)).not.toContain(issued.data.code);
    expect(doc.codeHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('refuses a code made for another store of the same draw', async () => {
    const campaign = await twoStoreCampaign();
    const forStoreA = await staffCode(campaign, merchantOf(campaign), storeIdOf(campaign, 0));
    const atStoreB = await json(await verify(postAs('/x', verifyBody(campaign, { token: printedToken(campaign, 1), staffOtp: forStoreA.data.code }))));
    expect(atStoreB).toMatchObject({ status: 400, code: 'STAFF_OTP_INVALID' });
  });

  it('refuses a code after 60 seconds', async () => {
    const campaign = await createCampaign();
    const issued = await staffCode(campaign, merchantOf(campaign));
    await LuckyDrawOtp.updateOne({ kind: 'store' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const late = await json(await verify(postAs('/x', verifyBody(campaign, { token: printedToken(campaign), staffOtp: issued.data.code }))));
    expect(late).toMatchObject({ status: 400, code: 'STAFF_OTP_INVALID' });
  });

  it('locks an IP out after 5 wrong codes, even before trying a right one', async () => {
    const campaign = await createCampaign();
    const issued = await staffCode(campaign, merchantOf(campaign));
    const ip = nextIp();
    const wrong = issued.data.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      expect((await verify(postAs('/x', verifyBody(campaign, { token: printedToken(campaign), staffOtp: wrong }), { ip }))).status).toBe(400);
    }
    const locked = await verify(postAs('/x', verifyBody(campaign, { token: printedToken(campaign), staffOtp: issued.data.code }), { ip }));
    expect(locked.status).toBe(429);
  });

  it('gives store staff a code for their own store only; other merchants get 404', async () => {
    const campaign = await twoStoreCampaign();
    await Account.collection.insertOne({ _id: campaign.merchantId, role: 'Merchant', email: `m${campaign.merchantId}@t.test` });
    const staffId = newId();
    const staff = { _id: staffId, role: 'Store_Staff', email: `s${staffId}@t.test`, parentId: campaign.merchantId, storeId: campaign.assignedStores[1].storeId };
    await Account.collection.insertOne(staff);

    const own = await staffCode(campaign, staff, storeIdOf(campaign, 0));
    expect(own).toMatchObject({ status: 201, data: { storeId: storeIdOf(campaign, 1), storeName: 'Pune Store' } });

    const strangerId = newId();
    const stranger = { _id: strangerId, role: 'Merchant', email: `x${strangerId}@t.test` };
    await Account.collection.insertOne(stranger);
    expect((await staffCode(campaign, stranger)).status).toBe(404);

    // A merchant with two stores must say which.
    expect((await staffCode(campaign, merchantOf(campaign))).status).toBe(400);
  });

  it('will not issue codes for a closed campaign', async () => {
    const campaign = await createCampaign({ status: 'paused' });
    expect((await staffCode(campaign, merchantOf(campaign))).status).toBe(409);
  });
});

describe('GET live-qr (store screen)', () => {
  it('returns a live code for the store that verify accepts, refreshed every 30 s', async () => {
    const campaign = await createCampaign();
    as({ _id: campaign.merchantId, role: 'Merchant' });
    const res = await liveQr(new Request(`http://localhost/api/lucky-draws/campaigns/${campaign._id}/live-qr`), params({ id: String(campaign._id) }));
    const body = await json(res);
    expect(body.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(body.data.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(body.data.poster).toMatchObject({ grandPrize: expect.any(String), totalWinners: expect.any(Number), totalValue: expect.any(Number) });
    expect(new Date(body.data.poster.drawDate).getTime()).toBeGreaterThan(0);
    expect(new Date(body.data.refreshAt) - Date.now()).toBeLessThanOrEqual(DYNAMIC_QR_PERIOD_MS);
    const token = new URL(body.data.url).searchParams.get('token');
    expect(readQrToken(token)).toMatchObject({ kind: 'dynamic', storeId: storeIdOf(campaign) });
    expect((await verify(postAs('/x', verifyBody(campaign, { token })))).status).toBe(200);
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
    expect((await verify(postAs('/x', verifyBody(campaign)))).status).toBe(200);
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
