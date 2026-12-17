/**
 * Request numbers like APR-2K26-483920: the same scheme as Lucky Draw codes
 * (lib/services/luckyDraw/claimCode.js): IST year plus six random digits from
 * crypto.randomInt, retried on the unique index if one is ever taken.
 */
import crypto from 'crypto';

const IST_OFFSET_MS = 330 * 60 * 1000;
const ATTEMPTS = 8;

export function makeRequestNumber(now = new Date(), random = crypto.randomInt) {
  const year = new Date(now.getTime() + IST_OFFSET_MS).getUTCFullYear();
  return `APR-2K${String(year % 100).padStart(2, '0')}-${random(100000, 1000000)}`;
}

/** Calls create(number) until it doesn't collide on requestNumber. */
export async function withUniqueRequestNumber(create, makeNumber = makeRequestNumber) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await create(makeNumber());
    } catch (error) {
      const taken = error?.code === 11000 && error?.keyPattern?.requestNumber;
      if (!taken || attempt >= ATTEMPTS) throw error;
    }
  }
}
