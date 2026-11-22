import crypto from 'crypto';

// crypto.randomInt allows a range of at most 2^48 - 1.
const RANGE = 2 ** 48 - 1;

/**
 * The draw's random numbers: a uniform number in [0, 1) from the operating system's
 * cryptographically secure generator (crypto.randomInt, 48 bits). Never Math.random, never seeded.
 */
export const cryptoRng = () => crypto.randomInt(0, RANGE) / RANGE;

/** A random whole number in [0, max), cryptographically secure. */
export const cryptoIndex = (max) => crypto.randomInt(0, max);

/**
 * mulberry32 PRNG seeded from the first 8 hex characters of `seedHex`. Only for tests that need a
 * repeatable result; real draws use cryptoRng.
 */
export function createSeededRng(seedHex) {
  let a = parseInt(String(seedHex).slice(0, 8), 16) >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks one winning entry per prize slot. Each pick is weighted by entriesGranted. After a customer
 * (phone number) wins, all of their entries leave the pool, so nobody wins two prizes in one draw.
 * When the pool runs out, the remaining slots stay unawarded (fewer winners than prizes).
 *
 * entries:    [{ _id, customerPhone, entriesGranted }]
 * prizeTiers: [{ rank, prizeDescription, prizeValue }]
 * options.ordered: the slots are already in draw order (grand prize first); otherwise rank order.
 */
export function selectWinners(entries, prizeTiers, rng = Math.random, { ordered = false } = {}) {
  const tiers = ordered ? [...prizeTiers] : [...prizeTiers].sort((a, b) => a.rank - b.rank);
  let pool = entries.filter((e) => e.entriesGranted > 0);
  const winners = [];

  for (const tier of tiers) {
    if (pool.length === 0) break;

    const total = pool.reduce((sum, e) => sum + e.entriesGranted, 0);
    let target = rng() * total;
    let picked = pool[pool.length - 1];
    for (const candidate of pool) {
      target -= candidate.entriesGranted;
      if (target < 0) {
        picked = candidate;
        break;
      }
    }

    winners.push({ rank: tier.rank, prizeDescription: tier.prizeDescription, prizeValue: tier.prizeValue || 0, entry: picked });
    pool = pool.filter((e) => e.customerPhone !== picked.customerPhone);
  }

  return winners;
}

/** One slot per winner, keeping the order given: a category with quantity 3 appears 3 times in a row. */
export function expandInDrawOrder(prizeTiers) {
  return prizeTiers.flatMap((tier) => Array.from({ length: Math.max(1, tier.quantity || 1) }, () => ({ ...tier })));
}
