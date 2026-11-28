import crypto from 'crypto';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import { ConflictError, UnauthorizedError, ValidationError } from '@/lib/errors';
import { RATE_LIMITS, STORE_OTP_TTL_MS } from '@/lib/luckyDraw/constants';
import {
  dynamicQrToken,
  entryAccessToken,
  hashSecret,
  printedQrToken,
  readEntryAccessToken,
  readQrToken,
  sixDigitCode,
} from '@/lib/luckyDraw/tokens';
import { assertBelow, claimOnce, enforce, hit } from '@/lib/rateLimit';
import { assertCampaignOpen, assertStoreTakesEntries, loadOpenCampaign, withCode } from './entryGate';
import { resolveStaffStore } from './staffEntryService';
import { prizeTotals } from '@/lib/luckyDraw/prizeCategories';

/**
 * How a QR entry proves the customer is at the store, before any personal details are taken.
 *
 *   Printed QR  permanent, one per store: /lucky-draw/<campaign>?token=<signed {campaign, store}>.
 *               On its own it proves nothing (it can be photographed), so the customer also types a
 *               6-digit code a staff member generated in the dashboard: 60 s, single use, bound to
 *               that campaign and store, stored hashed, attempts rate-limited.
 *   Live QR     shown on a screen at the store and replaced every 30 s with a new signed token for
 *               that campaign and store. Many customers can scan the same code while it is current;
 *               an expired one is refused.
 *
 * A good check returns a short-lived entry access token tied to this browser session
 * (cookie), which the mobile OTP and entry steps re-check. Everything is re-read from the
 * database at each step; nothing about the campaign or store is taken from the browser.
 */

const storeOtpHash = (campaignId, storeId, code) => hashSecret('store-otp', campaignId, storeId, code);

// ── Staff side ───────────────────────────────────────────────────────────────

async function staffQrStore({ account, campaignId, storeId, now }) {
  const { campaign, store } = await resolveStaffStore({
    account,
    campaignId,
    storeId,
    missingStoreMessage: 'Choose the store the customer is at',
  });
  assertCampaignOpen(campaign, now, 'qr');
  await assertStoreTakesEntries(campaign, store.storeId);
  return { campaign, store };
}

/** A staff member generates a 6-digit code for one customer at the printed QR. */
export async function issueStoreOtp({ account, campaignId, storeId = null, now = new Date() }) {
  await enforce(`ld:store-otp-issue:${account._id}`, RATE_LIMITS.storeOtpIssuePerAccount, now.getTime());
  const { campaign, store } = await staffQrStore({ account, campaignId, storeId, now });

  // Two live codes for the same store must differ, or one customer could use up the other's.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = sixDigitCode();
    const codeHash = storeOtpHash(campaign._id, store.storeId, code);
    const clash = await LuckyDrawOtp.exists({
      kind: 'store',
      campaignId: campaign._id,
      storeId: store.storeId,
      codeHash,
      usedAt: null,
      expiresAt: { $gt: now },
    });
    if (clash) continue;
    const expiresAt = new Date(now.getTime() + STORE_OTP_TTL_MS);
    await LuckyDrawOtp.create({
      kind: 'store',
      campaignId: campaign._id,
      storeId: store.storeId,
      codeHash,
      expiresAt,
      createdByAccountId: account._id,
    });
    return { code, expiresAt, storeId: String(store.storeId), storeName: store.storeName };
  }
  throw new ConflictError('Could not create a code. Please try again.');
}

/** The current live QR for a store's screen. The page asks again at refreshAt. */
export async function liveQr({ account, campaignId, storeId = null, origin, now = new Date() }) {
  const { campaign, store } = await staffQrStore({ account, campaignId, storeId, now });
  const { token, refreshAt, expiresAt } = dynamicQrToken(campaign._id, store.storeId, now.getTime());
  return {
    url: `${origin}/lucky-draw/${campaign._id}?token=${encodeURIComponent(token)}`,
    refreshAt,
    expiresAt,
    campaignName: campaign.name,
    storeId: String(store.storeId),
    storeName: store.storeName,
    poster: livePoster(campaign),
  };
}

/** What the store screen shows beside the QR: the top prize, how much is up for grabs, and the dates. */
function livePoster(campaign) {
  const tiers = campaign.prizeTiers || [];
  const grand = [...tiers].sort((a, b) => a.rank - b.rank)[0] || null;
  const { totalValue, totalWinners } = prizeTotals(tiers);
  return {
    grandPrize: grand?.prizeDescription || null,
    grandPrizeValue: grand?.prizeValue || 0,
    totalWinners,
    totalValue,
    entriesClose: campaign.endDate,
    drawDate: campaign.revealDate || campaign.endDate,
  };
}

/** The permanent printed QR link for one store. */
export function printedQrUrl(origin, campaignId, storeId) {
  return `${origin}/lucky-draw/${campaignId}?token=${encodeURIComponent(printedQrToken(campaignId, storeId))}`;
}

// ── Customer side ────────────────────────────────────────────────────────────

/**
 * Step 1 of a QR entry. Checks the scanned token (and the staff code for a printed QR) against
 * the campaign and store, and returns an entry access token for this browser session.
 */
export async function verifyQrAccess({ campaignId, token, staffOtp = null, ip = 'unknown', sessionId, now = new Date() }) {
  const at = now.getTime();
  await enforce(`ld:verify:ip:${ip}`, RATE_LIMITS.verifyPerIp, at);

  const qr = readQrToken(token, at);
  if (qr.error) throw withCode(new ValidationError(qr.error), qr.expired ? 'QR_EXPIRED' : 'QR_INVALID');
  // The QR must be for the campaign whose page is open; a code from another draw is refused.
  if (String(qr.campaignId) !== String(campaignId)) {
    throw withCode(new ValidationError('This QR code is for a different Lucky Draw.'), 'QR_INVALID');
  }

  const campaign = await loadOpenCampaign(qr.campaignId, now, 'qr');
  const store = await assertStoreTakesEntries(campaign, qr.storeId);

  let mode = 'dynamic_qr';
  if (qr.kind === 'printed') {
    mode = 'staff_otp';
    const ipKey = `ld:store-otp-fail:ip:${ip}`;
    const storeKey = `ld:store-otp-fail:store:${campaign._id}:${store.storeId}`;
    await assertBelow(ipKey, RATE_LIMITS.storeOtpFailuresPerIp, at);
    await assertBelow(storeKey, RATE_LIMITS.storeOtpFailuresPerStore, at);

    const code = String(staffOtp ?? '').trim();
    if (!code) throw withCode(new ValidationError('Enter the 6-digit code from the store staff.'), 'STAFF_OTP_REQUIRED');
    const consumed = /^\d{6}$/.test(code)
      ? await LuckyDrawOtp.findOneAndUpdate(
          {
            kind: 'store',
            campaignId: campaign._id,
            storeId: store.storeId,
            codeHash: storeOtpHash(campaign._id, store.storeId, code),
            usedAt: null,
            expiresAt: { $gt: now },
          },
          { $set: { usedAt: now } },
          { new: true },
        ).lean()
      : null;
    if (!consumed) {
      await Promise.all([hit(ipKey, RATE_LIMITS.storeOtpFailuresPerIp[1], at), hit(storeKey, RATE_LIMITS.storeOtpFailuresPerStore[1], at)]);
      throw withCode(new ValidationError('That code is wrong or has expired. Ask the staff for a new code.'), 'STAFF_OTP_INVALID');
    }
  }

  const access = entryAccessToken({ campaignId: campaign._id, storeId: store.storeId, mode, sessionId, now: at });
  return {
    accessToken: access.token,
    expiresAt: access.expiresAt,
    mode,
    store: { storeId: String(store.storeId), storeName: store.storeName, city: store.city || null },
  };
}

/** A new random browser-session id for the entry cookie. */
export const newEntrySessionId = () => crypto.randomBytes(24).toString('hex');

/**
 * Re-checks an entry access token at a later step (mobile OTP, final entry). Throws 401 with
 * code SCAN_AGAIN when it is missing, forged, expired, from another browser or for another campaign.
 */
export function requireEntryAccess(accessToken, sessionId, campaignId, now = new Date()) {
  const access = readEntryAccessToken(accessToken, sessionId, now.getTime());
  if (access.error) throw withCode(new UnauthorizedError(access.error), 'SCAN_AGAIN');
  if (campaignId && String(access.campaignId) !== String(campaignId)) {
    throw withCode(new UnauthorizedError('Please scan the store QR code again to enter.'), 'SCAN_AGAIN');
  }
  return access;
}

/** Marks an access token used. One QR check makes one entry. */
export async function consumeEntryAccess(access, now = new Date()) {
  const first = await claimOnce(`ld:access:${access.id}`, new Date(now.getTime() + 24 * 60 * 60 * 1000));
  if (!first) {
    throw withCode(new UnauthorizedError('This QR check has already been used. Please scan the store QR code again.'), 'SCAN_AGAIN');
  }
}
