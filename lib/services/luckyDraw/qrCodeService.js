import LuckyDrawQrCode from '@/models/luckyDrawQrCodeModel';
import { ConflictError, UnauthorizedError, ValidationError } from '@/lib/errors';
import { ENTRY_AUTH_TTL_MS, LIVE_QR_GRACE_MS, LIVE_QR_IDLE_MS, LIVE_QR_KEEP_MS } from '@/lib/luckyDraw/constants';
import { sessionHash } from '@/lib/luckyDraw/tokens';
import { withCode } from './entryGate';

/**
 * The life of a live QR code: showing → scanned → used (models/luckyDrawQrCodeModel.js).
 *
 * The code on a store's screen changes when a customer scans it, not on a timer. Every step below is
 * ONE conditional update, never a read followed by a write, so two phones scanning (or two submits)
 * at the same moment can't both succeed.
 */

const isDuplicateKey = (error) => error?.code === 11000;

/** Makes a code. 'demo' codes stand apart from the one on the store's screen. */
export function createQrCode({ campaignId, storeId, source = 'screen', now = new Date() }) {
  const at = now.getTime();
  return LuckyDrawQrCode.create({
    campaignId,
    storeId,
    source,
    status: 'showing',
    renewAt: new Date(at + LIVE_QR_IDLE_MS),
    expiresAt: new Date(at + LIVE_QR_IDLE_MS + LIVE_QR_GRACE_MS),
    deleteAt: new Date(at + LIVE_QR_KEEP_MS),
  });
}

/**
 * The code a store's screen shows now, making one when there is none: at the start, after a scan, or
 * when nobody has scanned the last one for LIVE_QR_IDLE_MS (so a photo of a quiet or closed screen
 * doesn't stay good for days).
 */
export async function currentQrCode({ campaignId, storeId, now = new Date() }) {
  const onScreen = { campaignId, storeId, status: 'showing', source: 'screen' };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await LuckyDrawQrCode.findOne(onScreen).sort({ _id: 1 }).lean();
    if (current && current.renewAt > now) return current;
    if (current) await LuckyDrawQrCode.updateOne({ _id: current._id, status: 'showing' }, { $set: { status: 'replaced' } });
    try {
      return (await createQrCode({ campaignId, storeId, now })).toObject();
    } catch (error) {
      // Another screen at this store made one first: show that one.
      if (!isDuplicateKey(error)) throw error;
    }
  }
  throw new ConflictError('Could not create a QR code. Please try again.');
}

/** Why the screen's last code went away: 'scanned' by a customer, or 'renewed'. */
export async function whyQrChanged({ qrCodeId, campaignId, storeId }) {
  const last = await LuckyDrawQrCode.findOne({ _id: qrCodeId, campaignId, storeId }).select('scannedAt').lean();
  return last?.scannedAt ? 'scanned' : 'renewed';
}

const expired = () =>
  withCode(new ValidationError('This QR code has expired. Please scan the code on the store screen again.'), 'QR_EXPIRED');

/** Which draw and store a scanned code is for. An unknown code (deleted long ago) reads as expired. */
export async function qrCodePlace(qrCodeId) {
  const code = await LuckyDrawQrCode.findById(qrCodeId).select('campaignId storeId').lean();
  if (!code) throw expired();
  return { campaignId: code.campaignId, storeId: code.storeId };
}

/**
 * A customer scanned the code: it becomes theirs alone, for ENTRY_AUTH_TTL_MS from this first scan.
 * The same browser may ask again (a refresh) and gets the same deadline. Returns { accessUntil }.
 */
export async function claimQrCode({ qrCodeId, campaignId, storeId, sessionId, now = new Date() }) {
  const mine = sessionHash(sessionId);
  const code = { _id: qrCodeId, campaignId, storeId };
  const claimed = await LuckyDrawQrCode.findOneAndUpdate(
    { ...code, status: { $in: ['showing', 'replaced'] }, expiresAt: { $gt: now } },
    { $set: { status: 'scanned', sessionHash: mine, scannedAt: now } },
    { new: true },
  ).lean();
  const record = claimed || (await LuckyDrawQrCode.findOne(code).lean());

  if (record?.scannedAt) {
    const accessUntil = new Date(record.scannedAt.getTime() + ENTRY_AUTH_TTL_MS);
    if (record.status === 'scanned' && record.sessionHash === mine && accessUntil > now) return { accessUntil };
    throw withCode(new ConflictError('This QR code has already been used. Please scan the new code on the store screen.'), 'QR_USED');
  }
  // Never scanned and too old, or deleted long ago.
  throw expired();
}

/** Uses the code up for this customer's entry. Only the browser that scanned it can, and only once. */
export async function spendQrCode({ qrCodeId, sessionId, now = new Date() }) {
  const spent = await LuckyDrawQrCode.findOneAndUpdate(
    { _id: qrCodeId, status: 'scanned', sessionHash: sessionHash(sessionId) },
    { $set: { status: 'used', usedAt: now } },
  ).lean();
  if (!spent) {
    throw withCode(new UnauthorizedError('This QR code has already been used. Please scan the new code on the store screen.'), 'SCAN_AGAIN');
  }
}

/** The entry could not be saved: the same customer may fix the problem and try again with this code. */
export async function releaseQrCode({ qrCodeId, sessionId }) {
  await LuckyDrawQrCode.updateOne(
    { _id: qrCodeId, status: 'used', sessionHash: sessionHash(sessionId) },
    { $set: { status: 'scanned', usedAt: null } },
  );
}
