import crypto from 'crypto';
import { DYNAMIC_QR_GRACE_MS, DYNAMIC_QR_PERIOD_MS, ENTRY_AUTH_TTL_MS } from './constants';

/**
 * Signed, server-issued Lucky Draw tokens. Nothing in them is trusted until the
 * HMAC checks out, and every route still re-reads the campaign and store from
 * the database: the token only says WHICH campaign and store the server itself
 * vouched for, and until when.
 *
 *   kind 'p'  printed QR    { c: campaignId, s: storeId }                 no expiry; useless without a staff OTP
 *   kind 'd'  dynamic QR    { c, s, p: period, n: nonce }                  valid for its 30 s period + grace
 *   kind 'a'  entry access  { c, s, m: mode, h: session hash, j: id, exp } issued after the QR check, single use
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, payload)).
 */

const DEV_SECRET = 'scratchx-lucky-draw-dev-only-secret';

function secret() {
  const value = process.env.LUCKY_DRAW_TOKEN_SECRET || process.env.COOKIE_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('LUCKY_DRAW_TOKEN_SECRET (or COOKIE_SECRET) must be set');
  }
  return DEV_SECRET;
}

const b64 = (buffer) => Buffer.from(buffer).toString('base64url');

function sign(body) {
  return b64(crypto.createHmac('sha256', secret()).update(body).digest());
}

export function encodeToken(payload) {
  const body = b64(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/** The payload when the signature is genuine, otherwise null. Never throws on bad input. */
export function decodeToken(token) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** Keyed hash for short codes (OTPs) and session ids: a 6-digit code is never stored as typed. */
export function hashSecret(...parts) {
  return crypto.createHmac('sha256', secret()).update(parts.map(String).join('|')).digest('hex');
}

export const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');

/** A uniformly random 6-digit code from the OS CSPRNG (never Math.random). */
export const sixDigitCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

// ── Printed QR ───────────────────────────────────────────────────────────────
export const printedQrToken = (campaignId, storeId) => encodeToken({ k: 'p', c: String(campaignId), s: String(storeId) });

// ── Dynamic QR ───────────────────────────────────────────────────────────────
export const qrPeriod = (now = Date.now()) => Math.floor(now / DYNAMIC_QR_PERIOD_MS);

export function dynamicQrToken(campaignId, storeId, now = Date.now()) {
  const period = qrPeriod(now);
  return {
    token: encodeToken({ k: 'd', c: String(campaignId), s: String(storeId), p: period, n: randomId(6) }),
    // When the screen should show the next code.
    refreshAt: new Date((period + 1) * DYNAMIC_QR_PERIOD_MS),
    // The last moment a customer can scan this one.
    expiresAt: new Date((period + 1) * DYNAMIC_QR_PERIOD_MS + DYNAMIC_QR_GRACE_MS),
  };
}

/**
 * Reads a scanned QR token. Returns { kind: 'printed'|'dynamic', campaignId, storeId } or
 * { error } with a customer-facing reason. A dynamic token from the future (clock tricks) or
 * past its period + grace is refused.
 */
export function readQrToken(token, now = Date.now()) {
  const payload = decodeToken(token);
  if (!payload || !payload.c || !payload.s) return { error: 'This QR code is not valid. Please scan the QR code at the store.' };
  if (payload.k === 'p') return { kind: 'printed', campaignId: payload.c, storeId: payload.s };
  if (payload.k === 'd' && Number.isInteger(payload.p)) {
    const start = payload.p * DYNAMIC_QR_PERIOD_MS;
    const end = start + DYNAMIC_QR_PERIOD_MS + DYNAMIC_QR_GRACE_MS;
    if (now < start - 5000 || now > end) {
      return { error: 'This QR code has expired. Please scan the code on the store screen again.', expired: true };
    }
    return { kind: 'dynamic', campaignId: payload.c, storeId: payload.s };
  }
  return { error: 'This QR code is not valid. Please scan the QR code at the store.' };
}

// ── Entry access token ───────────────────────────────────────────────────────
export function entryAccessToken({ campaignId, storeId, mode, sessionId, now = Date.now() }) {
  const expiresAt = new Date(now + ENTRY_AUTH_TTL_MS);
  const id = randomId(12);
  return {
    id,
    expiresAt,
    token: encodeToken({
      k: 'a',
      c: String(campaignId),
      s: String(storeId),
      m: mode,
      h: hashSecret('session', sessionId).slice(0, 32),
      j: id,
      exp: expiresAt.getTime(),
    }),
  };
}

/**
 * Checks an entry access token against the browser session it was issued to.
 * Returns { campaignId, storeId, mode, id } or { error }.
 */
export function readEntryAccessToken(token, sessionId, now = Date.now()) {
  const payload = decodeToken(token);
  if (!payload || payload.k !== 'a') return { error: 'Please scan the store QR code again to enter.' };
  if (!(payload.exp > now)) return { error: 'Your session has expired. Please scan the store QR code again.', expired: true };
  if (!sessionId || payload.h !== hashSecret('session', sessionId).slice(0, 32)) {
    return { error: 'Please scan the store QR code again on this phone to enter.' };
  }
  return { campaignId: payload.c, storeId: payload.s, mode: payload.m, id: payload.j };
}
