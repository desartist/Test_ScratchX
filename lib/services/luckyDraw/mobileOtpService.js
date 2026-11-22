import crypto from 'crypto';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError, InternalServerError, TooManyRequestsError, ValidationError } from '@/lib/errors';
import {
  ALREADY_REGISTERED_MESSAGE,
  DEFAULT_ENTRY_RULE,
  MOBILE_OTP_MAX_ATTEMPTS,
  MOBILE_OTP_RESEND_MS,
  MOBILE_OTP_TTL_MS,
  RATE_LIMITS,
} from '@/lib/luckyDraw/constants';
import { hashSecret, sixDigitCode } from '@/lib/luckyDraw/tokens';
import { assertBelow, enforce, hit } from '@/lib/rateLimit';
import { loadOpenCampaign, withCode } from './entryGate';
import { messages, sendSms, smsProviderConfigured } from './notifier';

/**
 * Customer mobile verification for QR entries: a 6-digit code by SMS, valid 5 minutes,
 * 5 tries, one resend a minute, at most 5 codes an hour per number and 10 per IP.
 * Only a keyed hash of the code is stored; the code is never returned by the API or
 * written to production logs.
 */

export const MOBILE = /^[0-9]{10}$/;
const otpHash = (campaignId, phone, code) => hashSecret('mobile-otp', campaignId, phone, code);

export const maskMobile = (phone) => `******${String(phone).slice(-4)}`;

/** Refuses with ALREADY_REGISTERED when this number already has an entry and the campaign allows one per customer. */
export async function assertNotRegistered(campaign, phone) {
  if ((campaign.entryRule || DEFAULT_ENTRY_RULE) !== 'one_per_customer') return;
  if (await LuckyDrawEntry.exists({ campaignId: campaign._id, customerPhone: phone })) {
    throw withCode(new ConflictError(ALREADY_REGISTERED_MESSAGE), 'ALREADY_REGISTERED');
  }
}

export async function sendMobileOtp({ campaignId, phone, ip = 'unknown', now = new Date() }) {
  if (!MOBILE.test(String(phone || ''))) throw new ValidationError('Enter a 10-digit mobile number');
  const at = now.getTime();
  const campaign = await loadOpenCampaign(campaignId, now, 'qr');
  await assertNotRegistered(campaign, phone);

  if (process.env.NODE_ENV === 'production' && !smsProviderConfigured()) {
    console.error('[LuckyDraw] mobile OTP requested but OTP_PROVIDER is not twilio or aws-sns');
    throw new InternalServerError('SMS is not configured');
  }

  const last = await LuckyDrawOtp.findOne({ kind: 'mobile', campaignId: campaign._id, phone }).sort({ createdAt: -1 }).lean();
  if (last && at - new Date(last.createdAt).getTime() < MOBILE_OTP_RESEND_MS) {
    const wait = Math.ceil((MOBILE_OTP_RESEND_MS - (at - new Date(last.createdAt).getTime())) / 1000);
    throw new TooManyRequestsError(`Please wait ${wait} seconds before asking for a new code.`, wait);
  }
  await enforce(`ld:mobile-otp:phone:${phone}`, RATE_LIMITS.mobileOtpSendPerPhone, at);
  await enforce(`ld:mobile-otp:ip:${ip}`, RATE_LIMITS.mobileOtpSendPerIp, at);

  const code = sixDigitCode();
  // A new code replaces any earlier one for this number.
  await LuckyDrawOtp.updateMany({ kind: 'mobile', campaignId: campaign._id, phone, usedAt: null }, { $set: { expiresAt: now } });
  const doc = await LuckyDrawOtp.create({
    kind: 'mobile',
    campaignId: campaign._id,
    phone,
    codeHash: otpHash(campaign._id, phone, code),
    expiresAt: new Date(at + MOBILE_OTP_TTL_MS),
  });

  try {
    await sendSms(phone, messages.mobileOtp({ campaignName: campaign.name, code }), { sensitive: true });
  } catch (error) {
    await LuckyDrawOtp.deleteOne({ _id: doc._id });
    console.error('[LuckyDraw] mobile OTP SMS failed', error.message);
    throw new InternalServerError('Could not send the SMS');
  }

  return {
    sentTo: maskMobile(phone),
    expiresInSeconds: MOBILE_OTP_TTL_MS / 1000,
    resendInSeconds: MOBILE_OTP_RESEND_MS / 1000,
  };
}

/** Checks and uses up the code. Throws ValidationError with code OTP_INVALID / OTP_EXPIRED. */
export async function verifyMobileOtp({ campaignId, phone, code, now = new Date() }) {
  const at = now.getTime();
  const failKey = `ld:mobile-otp-fail:${phone}`;
  await assertBelow(failKey, RATE_LIMITS.mobileOtpFailuresPerPhone, at);

  const typed = String(code ?? '').trim();
  if (!/^\d{6}$/.test(typed)) throw withCode(new ValidationError('Enter the 6-digit code we sent by SMS'), 'OTP_INVALID');

  const doc = await LuckyDrawOtp.findOne({ kind: 'mobile', campaignId, phone, usedAt: null }).sort({ createdAt: -1 });
  if (!doc || doc.expiresAt <= now) {
    throw withCode(new ValidationError('The code has expired. Please ask for a new one.'), 'OTP_EXPIRED');
  }
  if (doc.attempts >= MOBILE_OTP_MAX_ATTEMPTS) {
    throw withCode(new ValidationError('Too many wrong codes. Please ask for a new one.'), 'OTP_EXPIRED');
  }

  const expected = Buffer.from(doc.codeHash);
  const given = Buffer.from(otpHash(campaignId, phone, typed));
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    const updated = await LuckyDrawOtp.findOneAndUpdate({ _id: doc._id }, { $inc: { attempts: 1 } }, { new: true }).lean();
    await hit(failKey, RATE_LIMITS.mobileOtpFailuresPerPhone[1], at);
    const left = Math.max(0, MOBILE_OTP_MAX_ATTEMPTS - (updated?.attempts ?? MOBILE_OTP_MAX_ATTEMPTS));
    throw withCode(
      new ValidationError(left > 0 ? `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Please ask for a new one.'),
      'OTP_INVALID',
    );
  }

  // Atomic: two submits with the same code cannot both use it.
  const used = await LuckyDrawOtp.findOneAndUpdate(
    { _id: doc._id, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { new: true },
  ).lean();
  if (!used) throw withCode(new ValidationError('The code has expired. Please ask for a new one.'), 'OTP_EXPIRED');
  return true;
}
