import { IS_DEMO } from '@/lib/demoMode';

/*
 * Voixt (voixt.ai): one-time codes on WhatsApp. Voixt makes the 6-digit code, sends it with our
 * approved authentication template and answers with an otp_id (never the code); we later ask it to
 * check what the person typed.
 *
 *   POST {base}/whatsapp/otp/send    { connection_id, template_name, language_code, to, generate, reference }
 *   POST {base}/whatsapp/otp/verify  { otp_id, code }  -> { valid } or { valid: false, reason, attempts_remaining }
 *
 * Settings (server only):
 *   WHATSAPP_API_KEY      the Voixt API key (Bearer), with the otp:send and otp:verify permissions
 *   VOIXT_CONNECTION_ID   our WhatsApp number in Voixt
 *   VOIXT_OTP_TEMPLATE    the approved authentication template (default login_code)
 *   VOIXT_OTP_LANGUAGE    the template's language (default en_US)
 *   VOIXT_API_BASE        default https://api.voixt.ai/api/v1
 * Until the key and the connection are set, every caller keeps its old way of sending codes.
 * The key and the codes are never logged.
 */

const DEFAULT_BASE = 'https://api.voixt.ai/api/v1';
const TIMEOUT_MS = 10000;

// Verify reasons that mean "this code is finished, ask for a new one" (MISMATCH means try again).
export const OTP_DEAD_REASONS = ['EXPIRED', 'ALREADY_USED', 'TOO_MANY_ATTEMPTS', 'SUPERSEDED', 'NOT_FOUND', 'NOT_VERIFIABLE'];
// Send errors that mean "too many codes for now"; the caller shows a wait, not a fallback.
const RATE_CODES = ['RESEND_TOO_SOON', 'RECIPIENT_RATE_LIMITED', 'RATE_LIMITED', 'TOO_MANY_REQUESTS'];

/** One line for the server log: status, Voixt's reason and message (never the key or a code). */
export const describeVoixtError = (error) => `${error.status || '-'} ${error.code || ''} ${error.message || ''}`.trim();

export class VoixtError extends Error {
  constructor(message, { status = 0, code = null, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'VoixtError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  /** Too many codes for now (wait, don't switch channel). */
  get rateLimited() {
    return this.status === 429 || RATE_CODES.includes(this.code);
  }
}

/** True when WhatsApp codes can be sent (never in Demo Mode, which sends nothing). */
export function whatsappOtpEnabled() {
  return !IS_DEMO && !!process.env.WHATSAPP_API_KEY && !!process.env.VOIXT_CONNECTION_ID;
}

/** "9876543210" / "919876543210" / "+91 98765 43210" -> "+919876543210" */
export function toWhatsAppNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 10 ? `+91${digits}` : `+${digits}`;
}

async function call(path, body) {
  const base = String(process.env.VOIXT_API_BASE || DEFAULT_BASE).replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.WHATSAPP_API_KEY}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new VoixtError(error?.name === 'AbortError' ? 'WhatsApp service timed out' : 'WhatsApp service unreachable');
  } finally {
    clearTimeout(timer);
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    // Not JSON: handled below.
  }
  if (!res.ok || json?.status === false) {
    // Voixt names the reason in error_code (e.g. TEMPLATE_NOT_FOUND, RESEND_TOO_SOON).
    const code = json?.error_code || json?.code || json?.error?.code || json?.data?.error_code || json?.data?.code || json?.data?.reason || null;
    const retryAfterSeconds = Number(json?.retry_after_seconds ?? json?.data?.retry_after_seconds ?? json?.error?.retry_after_seconds) || null;
    throw new VoixtError(json?.message || `WhatsApp service error (${res.status})`, { status: res.status, code, retryAfterSeconds });
  }
  return json?.data || {};
}

/**
 * Sends a WhatsApp code to `phone`. `reference` labels the attempt (a resend with the same number and
 * reference replaces the old code). Returns { otpId, expiresAt, nextResendAt }.
 */
export async function sendWhatsAppOtp({ phone, reference = null, expirySeconds = 600, maxAttempts = 5 }) {
  const data = await call('/whatsapp/otp/send', {
    connection_id: process.env.VOIXT_CONNECTION_ID,
    template_name: process.env.VOIXT_OTP_TEMPLATE || 'login_code',
    language_code: process.env.VOIXT_OTP_LANGUAGE || 'en_US',
    to: toWhatsAppNumber(phone),
    generate: { length: 6, charset: 'numeric', expiry_seconds: expirySeconds, max_attempts: maxAttempts },
    ...(reference ? { reference: String(reference).slice(0, 120) } : {}),
  });
  if (!data.otp_id) throw new VoixtError('WhatsApp service did not return a code id');
  return {
    otpId: data.otp_id,
    expiresAt: data.expires_at ? new Date(data.expires_at) : new Date(Date.now() + expirySeconds * 1000),
    nextResendAt: data.next_resend_at ? new Date(data.next_resend_at) : null,
  };
}

/** Checks a code. Returns { valid: true } or { valid: false, reason, attemptsRemaining }. */
export async function verifyWhatsAppOtp({ otpId, code }) {
  const data = await call('/whatsapp/otp/verify', { otp_id: otpId, code: String(code) });
  if (data.valid === true) return { valid: true };
  return { valid: false, reason: data.reason || 'MISMATCH', attemptsRemaining: Number.isFinite(data.attempts_remaining) ? data.attempts_remaining : null };
}
