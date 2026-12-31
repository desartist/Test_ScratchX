import crypto from 'crypto';
import AccountCode from '@/models/accountCodeModel';
import { ConflictError, TooManyRequestsError, ValidationError } from '@/lib/errors';
import { DEMO_OTP_CODE, IS_DEMO } from '@/lib/demoMode';
import { hashSecret, sessionHash, sixDigitCode } from '@/lib/luckyDraw/tokens';
import { readCookie } from '@/lib/luckyDraw/response';
import { enforce } from '@/lib/rateLimit';
import { OTP_DEAD_REASONS, VoixtError, describeVoixtError, sendWhatsAppOtp, verifyWhatsAppOtp, whatsappOtpEnabled } from '@/lib/whatsapp/voixt';

/**
 * A code on WhatsApp for something a signed-in account does: activating the Lucky Draw add-on, or
 * changing its mobile number. It is tied to the account, the browser that asked, the purpose and the
 * number, valid 5 minutes, 5 tries, one resend a minute, 5 an hour.
 *
 * Without WhatsApp: in Demo Mode always the demo code; in development it is printed in the server
 * console; in production nothing is sent and the caller is told. Never in a response or in the logs.
 */
const TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const PER_HOUR = [5, 60 * 60 * 1000];
const COOKIE = 'sx_code_sid';

const withCode = (error, code) => Object.assign(error, { code });
const expired = () => withCode(new ValidationError('The code has expired. Please ask for a new one.'), 'CODE_EXPIRED');
const tooMany = () => withCode(new ValidationError('Too many wrong codes. Please ask for a new one.'), 'CODE_EXPIRED');
const incorrect = (left) => withCode(new ValidationError(`The code is incorrect.${left ? ` ${left} ${left === 1 ? 'try' : 'tries'} left.` : ''}`), 'CODE_INCORRECT');
const notSent = (message) => withCode(new ConflictError(message), 'CODE_NOT_SENT');
const hashOf = (doc, code) => hashSecret('account-code', doc._id, code);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The browser asking for codes: a random id in an httpOnly cookie. */
export function codeSession(request) {
  const value = readCookie(request, COOKIE);
  return value && /^[a-f0-9]{48}$/.test(value) ? value : null;
}
export const newCodeSession = () => crypto.randomBytes(24).toString('hex');
export function attachCodeSession(response, sessionId) {
  const parts = [`${COOKIE}=${sessionId}`, 'Path=/api', 'HttpOnly', 'SameSite=Lax', `Max-Age=${60 * 60}`];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  response.headers.append('Set-Cookie', parts.join('; '));
  return response;
}

/** Sends a new code to `phone` (10 digits); an earlier one for the same purpose stops working. */
export async function sendAccountCode({ accountId, phone, purpose, reference = '', sessionId, now = new Date() }) {
  const at = now.getTime();
  const last = await AccountCode.findOne({ accountId, purpose }).sort({ createdAt: -1 }).select('createdAt').lean();
  const wait = last ? Math.ceil((RESEND_MS - (at - new Date(last.createdAt).getTime())) / 1000) : 0;
  if (wait > 0) {
    // A code is already on its way: the page can go on to where it is typed.
    throw Object.assign(new TooManyRequestsError(`Please wait ${wait} seconds before asking for a new code.`, wait), { code: 'CODE_JUST_SENT', details: { resendInSeconds: wait } });
  }
  await enforce(`account-code:${purpose}:${accountId}`, PER_HOUR, at);
  await enforce(`account-code:phone:${phone}`, PER_HOUR, at);

  const doc = new AccountCode({ accountId, purpose, reference: String(reference), phone, sessionHash: sessionHash(sessionId), expiresAt: new Date(at + TTL_MS) });
  if (whatsappOtpEnabled()) {
    try {
      const sent = await sendWhatsAppOtp({ phone, reference: `${purpose}:${accountId}`, expirySeconds: TTL_MS / 1000, maxAttempts: MAX_ATTEMPTS });
      doc.providerRef = sent.otpId;
    } catch (error) {
      if (!(error instanceof VoixtError)) throw error;
      if (error.rateLimited) {
        const seconds = error.retryAfterSeconds || RESEND_MS / 1000;
        throw new TooManyRequestsError(`Please wait ${seconds} seconds before asking for a new code.`, seconds);
      }
      console.error('[AccountCode] WhatsApp code failed:', describeVoixtError(error));
      throw notSent("We couldn't send the code on WhatsApp. Check that this number uses WhatsApp, then try again.");
    }
  } else if (!IS_DEMO && process.env.NODE_ENV === 'production') {
    console.error('[AccountCode] code requested but WhatsApp is not set up (WHATSAPP_API_KEY, VOIXT_CONNECTION_ID)');
    throw notSent("We can't send codes right now. Please contact support.");
  } else {
    const code = IS_DEMO ? DEMO_OTP_CODE : sixDigitCode();
    doc.codeHash = hashOf(doc, code);
    if (!IS_DEMO) console.log(`[AccountCode] development code for ******${phone.slice(-4)}: ${code}`);
  }

  await AccountCode.updateMany({ accountId, purpose, usedAt: null, expiresAt: { $gt: now } }, { $set: { expiresAt: now } });
  await doc.save();
  return { expiresInSeconds: Math.max(1, Math.round((doc.expiresAt.getTime() - at) / 1000)), resendInSeconds: RESEND_MS / 1000 };
}

const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Compares with the hash we keep: a local code, or a WhatsApp code that was already right once. */
async function compareHash(doc, typed) {
  if (sameHash(doc.codeHash, hashOf(doc, typed))) return doc;
  const updated = await AccountCode.findOneAndUpdate({ _id: doc._id }, { $inc: { attempts: 1 } }, { new: true }).select('attempts').lean();
  const left = MAX_ATTEMPTS - (updated?.attempts ?? MAX_ATTEMPTS);
  throw left > 0 ? incorrect(left) : tooMany();
}

/**
 * Checks the code. A right one stays good until it is used (spendAccountCode) or expires, so pressing
 * the button twice, or again after a failed save, works. Throws CODE_INCORRECT or CODE_EXPIRED.
 */
export async function checkAccountCode({ accountId, phone, purpose, reference = '', sessionId, code, now = new Date() }) {
  const typed = String(code ?? '').trim();
  if (!/^\d{6}$/.test(typed)) throw withCode(new ValidationError('Enter the 6-digit code we sent you.'), 'CODE_INCORRECT');
  if (!sessionId) throw expired();
  const doc = await AccountCode.findOne({ accountId, purpose, usedAt: null }).sort({ createdAt: -1 }).lean();
  if (!doc || doc.expiresAt <= now || doc.phone !== phone || doc.reference !== String(reference) || doc.sessionHash !== sessionHash(sessionId)) throw expired();
  if (doc.attempts >= MAX_ATTEMPTS) throw tooMany();
  if (doc.codeHash) return compareHash(doc, typed);

  let result;
  try {
    result = await verifyWhatsAppOtp({ otpId: doc.providerRef, code: typed });
  } catch (error) {
    if (error instanceof VoixtError && OTP_DEAD_REASONS.includes(error.code)) result = { valid: false, reason: error.code };
    else throw notSent("We couldn't check the code right now. Please try again.");
  }
  if (result.valid) {
    await AccountCode.updateOne({ _id: doc._id }, { $set: { codeHash: hashOf(doc, typed) } });
    return doc;
  }
  if (result.reason === 'MISMATCH') {
    await AccountCode.updateOne({ _id: doc._id }, { $inc: { attempts: 1 } });
    if (result.attemptsRemaining === 0) throw tooMany();
    throw incorrect(result.attemptsRemaining);
  }
  if (result.reason === 'ALREADY_USED') {
    // The same button pressed twice: the other press was right a moment ago and is saving that.
    for (let i = 0; i < 10; i += 1) {
      const fresh = await AccountCode.findById(doc._id).lean();
      if (fresh?.codeHash) return compareHash(fresh, typed);
      await sleep(100);
    }
  }
  throw expired();
}

/** The code did its job and can't be used again. */
export const spendAccountCode = (doc, now = new Date()) => AccountCode.updateOne({ _id: doc._id, usedAt: null }, { $set: { usedAt: now } });
