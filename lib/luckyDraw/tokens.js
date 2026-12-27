import crypto from 'crypto';
import { ENTRY_AUTH_TTL_MS } from './constants';

/**
 * Signed, server-issued Lucky Draw tokens. Nothing in them is trusted until the
 * HMAC checks out, and every route still re-reads the campaign and store from
 * the database: the token only says WHICH campaign and store the server itself
 * vouched for, and until when.
 *
 *   kind 'a'  entry access  { c, s, m: mode, q: code id, h: session hash, j: id, exp } issued after the QR check, single use
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, payload)).
 *
 * The live QR has its own, much shorter form (liveQrToken): a short link makes a QR with fewer, bigger
 * squares, which phones read faster and from further away.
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

/** A browser session as it is stored in tokens and QR records (never the id itself). */
export const sessionHash = (sessionId) => hashSecret('session', sessionId).slice(0, 32);

export const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');

/** A uniformly random 6-digit code from the OS CSPRNG (never Math.random). */
export const sixDigitCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

// ── Live QR ──────────────────────────────────────────────────────────────────
// "l.<saved code id>.<signature>". Names one saved code (models/luckyDrawQrCodeModel.js); the record says
// which draw and store it is for and whether it still works. The signature is cut to 128 bits.
const LIVE_QR = /^l\.([a-f0-9]{24})\.([\w-]{22})$/;
const liveQrSignature = (qrCodeId) => sign(`live-qr|${qrCodeId}`).slice(0, 22);

export const liveQrToken = (qrCodeId) => `l.${qrCodeId}.${liveQrSignature(qrCodeId)}`;

/** The saved code's id when the signature is genuine, else null. */
function readLiveQrToken(token) {
  const [, qrCodeId, signature] = LIVE_QR.exec(typeof token === 'string' ? token : '') || [];
  if (!qrCodeId) return null;
  return crypto.timingSafeEqual(Buffer.from(liveQrSignature(qrCodeId)), Buffer.from(signature)) ? qrCodeId : null;
}

/**
 * Reads a scanned QR token. Returns { qrCodeId }, or { error, code } with a customer-facing reason. A
 * qrCodeId only proves the server made the code: qrCodeService knows its draw and store, and whether
 * it was already scanned or has expired.
 */
export function readQrToken(token) {
  const qrCodeId = readLiveQrToken(token);
  if (qrCodeId) return { qrCodeId };
  const payload = decodeToken(token);
  // Posters printed before the live QR became the only way in.
  if (payload?.k === 'p') return { error: 'This printed QR code is no longer used. Please scan the live QR code on the store screen.', code: 'QR_PRINTED' };
  // The earlier live code, which changed every 30 seconds.
  if (payload?.k === 'd') return { error: 'This QR code has expired. Please scan the code on the store screen again.', code: 'QR_EXPIRED' };
  return { error: 'This QR code is not valid. Please scan the QR code on the store screen.', code: 'QR_INVALID' };
}

// ── Entry access token ───────────────────────────────────────────────────────
/** `expiresAt` for a live QR is set by its first scan, so a page refresh never buys more time. */
export function entryAccessToken({ campaignId, storeId, mode, sessionId, qrCodeId = null, now = Date.now(), expiresAt = new Date(now + ENTRY_AUTH_TTL_MS) }) {
  const id = randomId(12);
  return {
    id,
    expiresAt,
    token: encodeToken({
      k: 'a',
      c: String(campaignId),
      s: String(storeId),
      m: mode,
      ...(qrCodeId ? { q: String(qrCodeId) } : {}),
      h: sessionHash(sessionId),
      j: id,
      exp: expiresAt.getTime(),
    }),
  };
}

/**
 * Checks an entry access token against the browser session it was issued to.
 * Returns { campaignId, storeId, mode, id, qrCodeId } or { error }.
 */
export function readEntryAccessToken(token, sessionId, now = Date.now()) {
  const payload = decodeToken(token);
  if (!payload || payload.k !== 'a') return { error: 'Please scan the store QR code again to enter.' };
  if (!(payload.exp > now)) return { error: 'Your session has expired. Please scan the store QR code again.', expired: true };
  if (!sessionId || payload.h !== sessionHash(sessionId)) {
    return { error: 'Please scan the store QR code again on this phone to enter.' };
  }
  return { campaignId: payload.c, storeId: payload.s, mode: payload.m, id: payload.j, qrCodeId: payload.q || null };
}

// ── Verified contact (step 2 → step 3 of a QR entry) ──────────────────────────────────────────
// The customer typed the emailed code for this mobile + email (POST /api/customer/lucky-draw/otp/verify);
// the entry (step 3: name + consent) then carries this proof instead of the code. Bound to the
// campaign and to the browser session, valid for VERIFIED_CONTACT_TTL_MS.
export const VERIFIED_CONTACT_TTL_MS = 15 * 60 * 1000;

export function verifiedContactToken({ campaignId, phone, email, sessionId, now = Date.now() }) {
  return encodeToken({
    k: 'v',
    c: String(campaignId),
    p: String(phone),
    e: String(email || ''),
    h: sessionHash(sessionId),
    exp: now + VERIFIED_CONTACT_TTL_MS,
  });
}

/** { phone, email } when the proof is genuine, unexpired, for this campaign and session; else null. */
export function readVerifiedContactToken(token, { campaignId, sessionId, now = Date.now() }) {
  const payload = decodeToken(token);
  if (!payload || payload.k !== 'v' || !(payload.exp > now)) return null;
  if (String(payload.c) !== String(campaignId)) return null;
  if (!sessionId || payload.h !== sessionHash(sessionId)) return null;
  return { phone: payload.p, email: payload.e || null };
}

// ── Remembered customer ("Welcome back, Rahul!") ───────────────────────────────────────────────
// After a verified entry, this phone remembers the customer for REMEMBER_TTL_MS for the same
// shop's draws (merchant), so the next entry skips the code. "Not you?" clears it.
export const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function rememberToken({ merchantId, phone, email, name, now = Date.now() }) {
  return encodeToken({
    k: 'r',
    m: String(merchantId),
    p: String(phone),
    e: String(email || ''),
    n: String(name || '').slice(0, 80),
    exp: now + REMEMBER_TTL_MS,
  });
}

/** { merchantId, phone, email, name } when genuine and unexpired; else null. */
export function readRememberToken(token, now = Date.now()) {
  const payload = decodeToken(token);
  if (!payload || payload.k !== 'r' || !(payload.exp > now) || !/^\d{10}$/.test(String(payload.p))) return null;
  return { merchantId: payload.m, phone: payload.p, email: payload.e || null, name: payload.n || '' };
}
