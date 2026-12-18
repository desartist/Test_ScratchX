import crypto from 'crypto';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError, InternalServerError, TooManyRequestsError, ValidationError } from '@/lib/errors';
import {
  ALREADY_REGISTERED_MESSAGE,
  DEFAULT_ENTRY_RULE,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_RESEND_MS,
  EMAIL_OTP_TTL_MS,
  RATE_LIMITS,
} from '@/lib/luckyDraw/constants';
import { isEmail } from '@/lib/luckyDraw/entryForm';
import { hashSecret, sixDigitCode } from '@/lib/luckyDraw/tokens';
import { assertBelow, enforce, hit } from '@/lib/rateLimit';
import { loadOpenCampaign, withCode } from './entryGate';
import { sendEmail } from './notifier';
import { IS_DEMO, DEMO_OTP_CODE } from '@/lib/demoMode';

/**
 * Verification for QR entries: a 6-digit code sent to the customer's EMAIL (never by SMS), valid
 * 5 minutes, 5 tries, one resend a minute, at most 5 codes an hour per email and per mobile number,
 * 10 per IP. The code is bound to the campaign, the mobile number and the email it was sent to, so
 * changing either after sending means asking for a new code. Only a keyed hash of the code is
 * stored; the code is never returned by the API or written to production logs.
 */

export const MOBILE = /^[0-9]{10}$/;

const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();
const otpHash = (campaignId, phone, email, code) => hashSecret('email-otp', campaignId, phone, email, code);

/** "as***@gmail.com" */
export function maskEmailAddress(email) {
  const [name, domain] = String(email).split('@');
  return `${name.slice(0, 2)}***@${domain}`;
}

function readContact({ phone, email }) {
  if (!MOBILE.test(String(phone || ''))) throw new ValidationError('Enter a 10-digit mobile number');
  const address = normalizeEmail(email);
  if (!address) throw new ValidationError('Enter your email address. We send the verification code there.');
  if (!isEmail(address)) throw new ValidationError('Enter a valid email address');
  return address;
}

/** Refuses with ALREADY_REGISTERED when this number already has an entry and the campaign allows one per customer. */
export async function assertNotRegistered(campaign, phone) {
  if ((campaign.entryRule || DEFAULT_ENTRY_RULE) !== 'one_per_customer') return;
  if (await LuckyDrawEntry.exists({ campaignId: campaign._id, customerPhone: phone })) {
    throw withCode(new ConflictError(ALREADY_REGISTERED_MESSAGE), 'ALREADY_REGISTERED');
  }
}

/** Emails a new 6-digit code for this campaign, mobile number and email. */
export async function sendEntryCode({ campaignId, phone, email, ip = 'unknown', now = new Date() }) {
  const address = readContact({ phone, email });
  const at = now.getTime();
  const campaign = await loadOpenCampaign(campaignId, now, 'qr');
  await assertNotRegistered(campaign, phone);

  if (!IS_DEMO && process.env.NODE_ENV === 'production' && !process.env.SMTP_HOST) {
    console.error('[LuckyDraw] verification email requested but SMTP_HOST is not set');
    throw new InternalServerError('Email is not configured');
  }

  const last = await LuckyDrawOtp.findOne({ kind: 'email', campaignId: campaign._id, phone }).sort({ createdAt: -1 }).lean();
  if (last && at - new Date(last.createdAt).getTime() < EMAIL_OTP_RESEND_MS) {
    const wait = Math.ceil((EMAIL_OTP_RESEND_MS - (at - new Date(last.createdAt).getTime())) / 1000);
    throw new TooManyRequestsError(`Please wait ${wait} seconds before asking for a new code.`, wait);
  }
  await enforce(`ld:email-otp:email:${address}`, RATE_LIMITS.emailOtpSendPerEmail, at);
  await enforce(`ld:email-otp:phone:${phone}`, RATE_LIMITS.emailOtpSendPerPhone, at);
  await enforce(`ld:email-otp:ip:${ip}`, RATE_LIMITS.emailOtpSendPerIp, at);

  // Demo Mode: always the same code — no email goes out, the entry page shows it as a hint.
  const code = IS_DEMO ? DEMO_OTP_CODE : sixDigitCode();
  // A new code replaces any earlier one for this number.
  await LuckyDrawOtp.updateMany({ kind: 'email', campaignId: campaign._id, phone, usedAt: null }, { $set: { expiresAt: now } });
  const doc = await LuckyDrawOtp.create({
    kind: 'email',
    campaignId: campaign._id,
    phone,
    email: address,
    codeHash: otpHash(campaign._id, phone, address, code),
    expiresAt: new Date(at + EMAIL_OTP_TTL_MS),
  });

  const sent = await sendEmail(address, 'luckyDrawOtp', { campaignName: campaign.name, code, minutes: EMAIL_OTP_TTL_MS / 60000 });
  if (!sent?.success) {
    await LuckyDrawOtp.deleteOne({ _id: doc._id });
    console.error('[LuckyDraw] verification email failed', sent?.error || 'unknown');
    throw new InternalServerError('Could not send the email');
  }

  return {
    sentTo: maskEmailAddress(address),
    expiresInSeconds: EMAIL_OTP_TTL_MS / 1000,
    resendInSeconds: EMAIL_OTP_RESEND_MS / 1000,
  };
}

/** Checks and uses up the code. Throws ValidationError with code OTP_INVALID / OTP_EXPIRED. */
export async function verifyEntryCode({ campaignId, phone, email, code, now = new Date() }) {
  const address = readContact({ phone, email });
  const at = now.getTime();
  const failKey = `ld:email-otp-fail:${address}`;
  await assertBelow(failKey, RATE_LIMITS.emailOtpFailuresPerEmail, at);

  const typed = String(code ?? '').trim();
  if (!/^\d{6}$/.test(typed)) throw withCode(new ValidationError('Enter the 6-digit code we sent to your email'), 'OTP_INVALID');

  const doc = await LuckyDrawOtp.findOne({ kind: 'email', campaignId, phone, usedAt: null }).sort({ createdAt: -1 });
  if (!doc || doc.expiresAt <= now) {
    throw withCode(new ValidationError('The code has expired. Please ask for a new one.'), 'OTP_EXPIRED');
  }
  if (doc.email !== address) {
    throw withCode(new ValidationError('The code was sent to a different email. Please ask for a new code.'), 'OTP_EXPIRED');
  }
  if (doc.attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
    throw withCode(new ValidationError('Too many wrong codes. Please ask for a new one.'), 'OTP_EXPIRED');
  }

  const expected = Buffer.from(doc.codeHash);
  const given = Buffer.from(otpHash(campaignId, phone, address, typed));
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    const updated = await LuckyDrawOtp.findOneAndUpdate({ _id: doc._id }, { $inc: { attempts: 1 } }, { new: true }).lean();
    await hit(failKey, RATE_LIMITS.emailOtpFailuresPerEmail[1], at);
    const left = Math.max(0, EMAIL_OTP_MAX_ATTEMPTS - (updated?.attempts ?? EMAIL_OTP_MAX_ATTEMPTS));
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
