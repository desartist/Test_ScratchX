import RateLimitBucket from '@/models/rateLimitBucketModel';
import { TooManyRequestsError } from '@/lib/errors';

/**
 * MongoDB-backed fixed-window rate limiting. Works on serverless deploys with
 * no Redis: every instance counts in the same collection, with one atomic
 * upsert per request. Buckets expire on their own (TTL index).
 */

function bucket(key, windowMs, now) {
  const index = Math.floor(now / windowMs);
  return { id: `${key}:${index}`, expiresAt: new Date((index + 1) * windowMs), retryAfter: Math.ceil(((index + 1) * windowMs - now) / 1000) };
}

/** Counts one request against `key` and returns the count in this window. */
export async function hit(key, windowMs, now = Date.now()) {
  const b = bucket(key, windowMs, now);
  const doc = await RateLimitBucket.findOneAndUpdate(
    { _id: b.id },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: b.expiresAt } },
    { upsert: true, new: true, projection: { count: 1 } },
  ).lean();
  return doc.count;
}

/** How many requests `key` has used in this window, without counting one. */
export async function used(key, windowMs, now = Date.now()) {
  const doc = await RateLimitBucket.findById(bucket(key, windowMs, now).id).select('count').lean();
  return doc?.count || 0;
}

const message = (seconds) =>
  seconds > 90 ? `Too many attempts. Please try again in ${Math.ceil(seconds / 60)} minutes.` : `Too many attempts. Please try again in ${seconds} seconds.`;

/** Counts one request and throws TooManyRequestsError (429) once `limit` is passed. */
export async function enforce(key, [limit, windowMs], now = Date.now()) {
  const count = await hit(key, windowMs, now);
  if (count > limit) {
    const { retryAfter } = bucket(key, windowMs, now);
    throw new TooManyRequestsError(message(retryAfter), retryAfter);
  }
  return count;
}

/** Throws when `key` has already used up `limit` (for counters that only count failures). */
export async function assertBelow(key, [limit, windowMs], now = Date.now()) {
  if ((await used(key, windowMs, now)) >= limit) {
    const { retryAfter } = bucket(key, windowMs, now);
    throw new TooManyRequestsError(message(retryAfter), retryAfter);
  }
}

/**
 * Records that `key` has been used, once. Returns true the first time and false on every
 * later call (until expiresAt). Used to make a signed token single-use.
 */
export async function claimOnce(key, expiresAt) {
  try {
    await RateLimitBucket.create({ _id: `once:${key}`, count: 1, expiresAt });
    return true;
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

/** The caller's IP as the edge saw it (first x-forwarded-for hop), or 'unknown'. */
export function clientIp(request) {
  const forwarded = request?.headers?.get?.('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request?.headers?.get?.('x-real-ip') || 'unknown';
}
