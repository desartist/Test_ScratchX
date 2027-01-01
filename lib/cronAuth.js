// Cron endpoints: a request is allowed only when the server has a secret configured AND the
// request presents exactly that secret. Compared in constant time. No secret configured means
// no access (fail closed), never "open in dev".
import { createHash, timingSafeEqual } from 'crypto';

const digest = (value) => createHash('sha256').update(String(value)).digest();

/** True when `provided` equals `expected` and `expected` is set. Constant time. */
export function secretMatches(provided, expected) {
  if (!expected || typeof provided !== 'string' || !provided) return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

/** For "Authorization: Bearer <secret>" headers. */
export function bearerMatches(request, expected) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return secretMatches(token, expected);
}
