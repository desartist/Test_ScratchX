import crypto from 'crypto';
import { ENTRY_SESSION_COOKIE } from './constants';
import { readCookie } from './response';

/**
 * The browser session a QR entry belongs to: a random id in an httpOnly cookie, scoped to
 * the customer Lucky Draw API. The entry access token carries a hash of it, so a token copied
 * to another phone (or out of a screenshot) does not work there.
 */

const VALID = /^[a-f0-9]{48}$/;

export function entrySessionId(request) {
  const value = readCookie(request, ENTRY_SESSION_COOKIE);
  return value && VALID.test(value) ? value : null;
}

/** The existing session id, or a new one (and whether the response must set the cookie). */
export function ensureEntrySession(request) {
  const existing = entrySessionId(request);
  if (existing) return { sessionId: existing, isNew: false };
  return { sessionId: crypto.randomBytes(24).toString('hex'), isNew: true };
}

export function attachEntrySession(response, sessionId) {
  const parts = [
    `${ENTRY_SESSION_COOKIE}=${sessionId}`,
    'Path=/api/customer/lucky-draw',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${24 * 60 * 60}`,
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  response.headers.append('Set-Cookie', parts.join('; '));
  return response;
}
