import { REMEMBER_TTL_MS, readRememberToken, rememberToken } from './tokens';
import { readCookie } from './response';

/**
 * "Welcome back" for Lucky Draw QR entries: an httpOnly cookie holding a signed token with the
 * customer's verified mobile, email and name, for one shop (merchant), for 30 days. Scoped to the
 * customer Lucky Draw API, like the entry session cookie. Nothing in it is trusted until the
 * signature checks out, and it only counts for the merchant it was issued for.
 */
export const REMEMBER_COOKIE = 'ld_me';
const COOKIE_PATH = '/api/customer/lucky-draw';

/** The remembered customer for this merchant, or null. */
export function rememberedCustomer(request, merchantId) {
  const value = readRememberToken(readCookie(request, REMEMBER_COOKIE));
  if (!value || !merchantId || String(value.merchantId) !== String(merchantId)) return null;
  return value;
}

function cookie(value, maxAgeSeconds) {
  const parts = [`${REMEMBER_COOKIE}=${value}`, `Path=${COOKIE_PATH}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

export function attachRememberedCustomer(response, { merchantId, phone, email, name }) {
  response.headers.append('Set-Cookie', cookie(rememberToken({ merchantId, phone, email, name }), Math.floor(REMEMBER_TTL_MS / 1000)));
  return response;
}

export function clearRememberedCustomer(response) {
  response.headers.append('Set-Cookie', cookie('', 0));
  return response;
}

/** "98******59"-style mask for showing a remembered number back to its owner. */
export const maskPhone = (phone) => {
  const p = String(phone || '');
  return p.length === 10 ? `${p.slice(0, 2)}${'•'.repeat(6)}${p.slice(-2)}` : '••••••••••';
};
