/**
 * One-time codes on WhatsApp through Voixt (lib/whatsapp/voixt.js): the Lucky Draw entry code, the
 * winner's prize link and phone login, with a fake Voixt behind global fetch. Also the fallbacks
 * when WhatsApp can't send: the last 4 digits for the prize link, the console for login in
 * development. A Lucky Draw entry code never goes anywhere else, least of all by email.
 */
jest.mock('@/lib/featureFlags', () => ({ ...jest.requireActual('@/lib/featureFlags'), LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('ioredis', () => jest.fn(() => ({ get: async () => null, setex: async () => 'OK', on: () => {} })));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import OTP from '@/models/otpModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import { sendEmail, sendSms } from '@/lib/services/luckyDraw/notifier';
import { sendWhatsAppOtp, verifyWhatsAppOtp, VoixtError } from '@/lib/whatsapp/voixt';
import { POST as sendOtp } from '@/app/api/customer/lucky-draw/otp/route';
import { POST as verifyCode } from '@/app/api/customer/lucky-draw/otp/verify/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { GET as getCampaign } from '@/app/api/customer/lucky-draw/campaigns/[id]/route';
import otpService from '@/lib/otpService';
import { sendEntryCode } from '@/lib/services/luckyDraw/emailOtpService';
import { pickWinner, sendPickNow } from '@/lib/services/luckyDraw/pickService';
import { openWinnerLink, sendWinnerCode, verifyWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';
import { createCampaign, createOpenDraw, createEntry, nextPhone, DAY } from '../helpers/luckyDrawFixtures';
import { postAs, verifiedAccess } from '../helpers/luckyDrawQr';
import { voixt, useFakeVoixt } from '../helpers/fakeVoixt';

beforeAll(async () => {
  await Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), LuckyDrawWinner.init(), RateLimitBucket.init()]);
});
useFakeVoixt();
beforeEach(() => {
  sendEmail.mockClear();
  sendSms.mockClear();
});

const json = async (res) => ({ status: res.status, ...(await res.json()) });

describe('Voixt client', () => {
  it('sends the documented request and reads the answers', async () => {
    const sent = await sendWhatsAppOtp({ phone: '9876543210', reference: 'login:x', expirySeconds: 300, maxAttempts: 5 });
    expect(sent.otpId).toBe(`otp-${voixt.seq}`);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.voixt.ai/api/v1/whatsapp/otp/send');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', Authorization: 'Bearer test-voixt-key' });
    expect(JSON.parse(init.body)).toEqual({
      connection_id: '3f2b9c1e-7a4d-4e1b-9c2f-111111111111',
      template_name: 'login_code',
      language_code: 'en_US',
      to: '+919876543210',
      generate: { length: 6, charset: 'numeric', expiry_seconds: 300, max_attempts: 5 },
      reference: 'login:x',
    });
    expect(await verifyWhatsAppOtp({ otpId: sent.otpId, code: '000000' })).toEqual({ valid: false, reason: 'MISMATCH', attemptsRemaining: 4 });
    expect(await verifyWhatsAppOtp({ otpId: sent.otpId, code: '123456' })).toEqual({ valid: true });

    voixt.failSend = 1;
    await expect(sendWhatsAppOtp({ phone: '9876543210' })).rejects.toMatchObject({ name: 'VoixtError', status: 404, code: 'TEMPLATE_NOT_FOUND' });
  });
});

describe('Lucky Draw entry code on WhatsApp', () => {
  const MOBILE = '9812345601';

  async function start(campaign, extra = {}) {
    const access = await verifiedAccess(campaign);
    const base = { campaignId: String(campaign._id), accessToken: access.accessToken, customerMobile: MOBILE, customerEmail: '', ...extra };
    return { access, base };
  }

  it('the draw page says the code comes on WhatsApp and the email is optional', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign);
    const res = await getCampaign(new Request(`http://localhost/x`), { params: Promise.resolve({ id: String(campaign._id) }) });
    expect((await res.json()).data).toMatchObject({ codeRequired: true, codeChannel: 'whatsapp' });
  });

  it('mobile only → WhatsApp code → name + consent → entry, with no email anywhere', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign);
    const { access, base } = await start(campaign);

    const sent = await json(await sendOtp(postAs('/x', base, { cookie: access.cookie })));
    expect(sent.status).toBe(200);
    expect(sent.data).toMatchObject({ channel: 'whatsapp', sentTo: 'XXXXXX5601' });
    expect(voixt.sent.at(-1).to).toBe('+919812345601');
    expect(sendEmail).not.toHaveBeenCalled();
    const saved = await LuckyDrawOtp.findOne({ campaignId: campaign._id, phone: MOBILE }).lean();
    expect(saved).toMatchObject({ kind: 'whatsapp', providerRef: `otp-${voixt.seq}` });
    expect(saved.codeHash).toBeUndefined();

    const wrong = await json(await verifyCode(postAs('/x', { ...base, code: '111111' }, { cookie: access.cookie })));
    expect(wrong).toMatchObject({ status: 400, code: 'OTP_INVALID' });
    expect(wrong.error).toContain('4 tries left');

    const ok = await json(await verifyCode(postAs('/x', { ...base, code: '123456' }, { cookie: access.cookie })));
    expect(ok.status).toBe(200);
    expect(ok.data.maskedEmail).toBeNull();

    const entered = await json(
      await participate(postAs('/x', { ...base, customerName: 'Ravi Kumar', consent: true, verifiedToken: ok.data.verifiedToken }, { cookie: access.cookie })),
    );
    expect(entered.status).toBe(201);
    expect(entered.data.entryCode).toMatch(/^SX-2K\d{2}-\d{6}$/);
  });

  it('never emails the code: WhatsApp fails, an email was given, and the customer is told', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign);
    const { access, base } = await start(campaign, { customerEmail: 'ravi@example.com' });
    voixt.failSend = 1;
    const sent = await json(await sendOtp(postAs('/x', base, { cookie: access.cookie })));
    expect(sent).toMatchObject({ status: 409, code: 'WHATSAPP_FAILED' });
    expect(sent.error).not.toMatch(/email/i);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await LuckyDrawOtp.countDocuments({ phone: MOBILE, campaignId: campaign._id })).toBe(0);
    // Nothing went out, so they can try again straight away.
    expect((await sendOtp(postAs('/x', base, { cookie: access.cookie }))).status).toBe(200);
  });

  it('without Voixt: a console code in development, and a clear refusal in production', async () => {
    delete process.env.VOIXT_CONNECTION_ID;
    const campaign = await createCampaign();
    await createOpenDraw(campaign);
    const { access, base } = await start(campaign, { customerEmail: 'ravi@example.com' });
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      await expect(sendEntryCode({ campaignId: campaign._id, phone: MOBILE, email: 'ravi@example.com' })).rejects.toMatchObject({ statusCode: 409, code: 'WHATSAPP_FAILED' });
      expect(log).not.toHaveBeenCalled();
      process.env.NODE_ENV = env;

      const sent = await json(await sendOtp(postAs('/x', base, { cookie: access.cookie })));
      expect(sent.status).toBe(200);
      const code = log.mock.calls.map(([line]) => String(line).match(/entry code for XXXXXX5601: (\d{6})/)?.[1]).find(Boolean);
      expect(JSON.stringify(sent)).not.toContain(code);
      expect((await verifyCode(postAs('/x', { ...base, code }, { cookie: access.cookie }))).status).toBe(200);
    } finally {
      process.env.NODE_ENV = env;
      errors.mockRestore();
      log.mockRestore();
    }
    expect(sendEmail).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('winner prize link confirmed with a WhatsApp code', () => {
  const PHONE_A = 'device-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  let codeSeq = 990000;

  async function messagedWinner() {
    const campaign = await createCampaign({ drawType: 'physical', startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - 1000) });
    const draw = await createOpenDraw(campaign);
    codeSeq += 1;
    const phone = nextPhone();
    const entry = await createEntry(campaign, draw, { customerPhone: phone, entryCode: `SX-2K26-${codeSeq}` });
    const merchantId = String(campaign.merchantId);
    const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
    await sendPickNow(merchantId, String(draw._id), String(winner._id));
    const token = sendSms.mock.calls.at(-1)[1].match(/\/lucky-draw\/win\/([A-Za-z0-9_-]+)/)[1];
    return { token, phone, winnerId: String(winner._id) };
  }

  it('sends the code to the winner on WhatsApp; the right code locks the link to this phone', async () => {
    const { token, phone } = await messagedWinner();
    expect((await openWinnerLink({ token, deviceId: PHONE_A })).method).toBe('whatsapp');

    // The last 4 digits are not accepted while WhatsApp works.
    await expect(verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A })).rejects.toThrow('6-digit code');

    expect(await sendWinnerCode({ token, deviceId: PHONE_A })).toMatchObject({ method: 'whatsapp', sent: true });
    expect(voixt.sent.at(-1).to).toBe(`+91${phone}`);
    await expect(sendWinnerCode({ token, deviceId: PHONE_A })).rejects.toThrow('wait');

    await expect(verifyWinnerLink({ token, code: '000000', deviceId: PHONE_A })).rejects.toThrow('That code is wrong');
    const card = await verifyWinnerLink({ token, code: '123456', deviceId: PHONE_A });
    expect(card).toMatchObject({ verified: true, state: 'won' });
  });

  it('falls back to the last 4 digits when the WhatsApp code cannot be sent', async () => {
    const { token, phone, winnerId } = await messagedWinner();
    voixt.failSend = 1;
    expect(await sendWinnerCode({ token, deviceId: PHONE_A })).toMatchObject({ method: 'last4', fallback: true });
    expect((await LuckyDrawWinner.findById(winnerId)).claimOtpFallback).toBe(true);
    expect((await openWinnerLink({ token, deviceId: PHONE_A })).method).toBe('last4');
    expect((await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A })).verified).toBe(true);
  });
});

describe('phone login code on WhatsApp', () => {
  it('sends the login code on WhatsApp and Voixt checks it', async () => {
    const phone = '+919811100001';
    const sent = await otpService.generateOTP(phone, 'Login');
    expect(sent).toMatchObject({ channel: 'whatsapp' });
    const doc = await OTP.findOne({ phone }).sort({ createdAt: -1 }).lean();
    expect(doc).toMatchObject({ channel: 'whatsapp', providerRef: `otp-${voixt.seq}` });
    expect(doc.code).toBeUndefined();
    expect(voixt.sent.at(-1)).toMatchObject({ to: phone, reference: `login:${phone}` });

    await expect(otpService.verifyOTP(phone, '000000')).rejects.toThrow('Invalid OTP code. 2 attempts remaining.');
    const verified = await otpService.verifyOTP(phone, '123456');
    expect(verified.isVerified).toBe(true);
  });

  it('falls back to the SMS / console code outside production when WhatsApp fails', async () => {
    const phone = '+919811100002';
    voixt.failSend = 1;
    // The fallback uses whatever OTP_PROVIDER says; the console one here (a local .env may name Twilio).
    const provider = (await import('@/lib/otpProvider')).default;
    const before = provider.provider;
    provider.provider = 'console';
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const sent = await otpService.generateOTP(phone, 'Login');
    expect(sent.channel).toBe('sms');
    const doc = await OTP.findOne({ phone }).sort({ createdAt: -1 }).lean();
    expect(doc.channel).toBe('sms');
    expect((await otpService.verifyOTP(phone, doc.code)).isVerified).toBe(true);
    provider.provider = before;
    log.mockRestore();
    err.mockRestore();
  });
});
