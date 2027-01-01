import crypto from 'crypto';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';

const IST_OFFSET_MS = 330 * 60 * 1000;
const SX_CODE = /^SX2K(\d{2})(\d{6})$/;

/**
 * A ScratchX code such as SX-2K26-482125: "SX", "2K" and the year's last two digits (IST), then six
 * random digits from crypto.randomInt. Used for Lucky Draw entry ids and claim codes alike.
 */
export function sxCode(now = new Date(), random = crypto.randomInt) {
  const year = new Date(now.getTime() + IST_OFFSET_MS).getUTCFullYear();
  return `SX-2K${String(year % 100).padStart(2, '0')}-${random(100000, 1000000)}`;
}

/** A winner's claim code, in the same SX-2K26-482125 format as the entry ids. */
export function generateClaimCode(now = new Date(), random = crypto.randomInt) {
  return sxCode(now, random);
}

/**
 * `count` claim codes no winner already has and that differ from each other. Codes already taken
 * are redrawn before anything is saved, so one unlucky code never undoes a whole draw; the unique
 * index on claimCode still refuses the rare code taken in between.
 */
export async function uniqueClaimCodes(count, { now = new Date(), random = crypto.randomInt, attempts = 8 } = {}) {
  const codes = new Set();
  for (let attempt = 1; codes.size < count; attempt += 1) {
    if (attempt > attempts) throw new Error('Could not create unique claim codes, please try again');
    // A bounded number of draws per attempt: repeats are skipped, never waited out.
    const candidates = [];
    const need = count - codes.size;
    for (let draws = 0; candidates.length < need && draws < need * 10; draws += 1) {
      const code = generateClaimCode(now, random);
      if (!codes.has(code) && !candidates.includes(code)) candidates.push(code);
    }
    const taken = new Set((await LuckyDrawWinner.find({ claimCode: { $in: candidates } }).select('claimCode').lean()).map((w) => w.claimCode));
    for (const code of candidates) if (!taken.has(code)) codes.add(code);
  }
  return [...codes];
}

/**
 * What staff typed, as stored: upper case, and a new-style code with its dashes put back
 * ("sx2k26482125" or "SX 2K26 482125" → "SX-2K26-482125"). Older 8-character codes are unchanged.
 */
export function normalizeClaimCode(value) {
  const code = String(value || '').trim().toUpperCase();
  const compact = code.replace(/[^A-Z0-9]/g, '');
  const match = compact.match(SX_CODE);
  return match ? `SX-2K${match[1]}-${match[2]}` : code;
}
