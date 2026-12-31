import crypto from 'crypto';
import { UnauthorizedError, ValidationError } from '@/lib/errors';
import { LIVE_QR_POLL_MS, RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { entryAccessToken, liveQrToken, readEntryAccessToken, readQrToken } from '@/lib/luckyDraw/tokens';
import { LUCKY_DRAW_EMAIL_OTP_REQUIRED } from '@/lib/featureFlags';
import { enforce } from '@/lib/rateLimit';
import { assertEntriesLeft, assertEntriesLeftForScreen } from './entryCredits';
import { assertCampaignOpen, assertStoreTakesEntries, loadOpenCampaign, withCode } from './entryGate';
import { claimQrCode, currentQrCode, qrCodePlace, spendQrCode, whyQrChanged } from './qrCodeService';
import { resolveStaffStore } from './staffEntryService';
import { prizeTotals } from '@/lib/luckyDraw/prizeCategories';

/**
 * How a QR entry proves the customer is at the store, before any personal details are taken.
 *
 * The live QR is shown on a screen at the store. Each code is saved (qrCodeService) and belongs to
 * the first customer who scans it: the screen then shows a new one, and that code makes one entry.
 * Anyone else who opens it is told to scan the new code. The printed QR (with a 6-digit staff code)
 * is gone; an old poster answers QR_PRINTED.
 *
 * A good check returns a short-lived entry access token tied to this browser session
 * (cookie), which the mobile OTP and entry steps re-check. Everything is re-read from the
 * database at each step; nothing about the campaign or store is taken from the browser.
 */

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
  await assertEntriesLeftForScreen(campaign.merchantId, { isOwner: account.role === 'Merchant', now });
  return { campaign, store };
}

/**
 * The current live QR for a store's screen, which asks again every `pollMs`. `have` is the code the
 * screen shows already: the answer is only { changed: false } while nobody has scanned it, and
 * otherwise says why it changed (reason: 'scanned' | 'renewed').
 */
export async function liveQr({ account, campaignId, storeId = null, origin, have = null, now = new Date() }) {
  const { campaign, store } = await staffQrStore({ account, campaignId, storeId, now });
  const code = await currentQrCode({ campaignId: campaign._id, storeId: store.storeId, now });
  const qrCodeId = String(code._id);
  if (have === qrCodeId) return { changed: false, qrCodeId, pollMs: LIVE_QR_POLL_MS };

  const known = /^[a-f0-9]{24}$/.test(String(have || ''));
  return {
    changed: true,
    reason: known ? await whyQrChanged({ qrCodeId: have, campaignId: campaign._id, storeId: store.storeId }) : null,
    qrCodeId,
    pollMs: LIVE_QR_POLL_MS,
    url: `${origin}/lucky-draw/${campaign._id}?token=${liveQrToken(qrCodeId)}`,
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
    // How customers prove their number: 'whatsapp' | null (no code).
    codeChannel: LUCKY_DRAW_EMAIL_OTP_REQUIRED === true ? 'whatsapp' : null,
  };
}

// ── Customer side ────────────────────────────────────────────────────────────

/**
 * Step 1 of a QR entry. Checks the scanned code against the campaign and store, and returns an
 * entry access token for this browser session. The code is claimed last, after every other check,
 * so a refused scan never uses one up.
 */
export async function verifyQrAccess({ campaignId, token, ip = 'unknown', sessionId, now = new Date() }) {
  const at = now.getTime();
  await enforce(`ld:verify:ip:${ip}`, RATE_LIMITS.verifyPerIp, at);

  const qr = readQrToken(token);
  if (qr.error) throw withCode(new ValidationError(qr.error), qr.code);
  const place = await qrCodePlace(qr.qrCodeId);
  // The QR must be for the campaign whose page is open; a code from another draw is refused.
  if (String(place.campaignId) !== String(campaignId)) {
    throw withCode(new ValidationError('This QR code is for a different Lucky Draw.'), 'QR_INVALID');
  }

  const campaign = await loadOpenCampaign(place.campaignId, now, 'qr');
  const store = await assertStoreTakesEntries(campaign, place.storeId);
  await assertEntriesLeft(campaign.merchantId, now);

  const { accessUntil } = await claimQrCode({ qrCodeId: qr.qrCodeId, campaignId: campaign._id, storeId: store.storeId, sessionId, now });
  const mode = 'dynamic_qr';
  const access = entryAccessToken({ campaignId: campaign._id, storeId: store.storeId, mode, sessionId, qrCodeId: qr.qrCodeId, now: at, expiresAt: accessUntil });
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
  // From a printed QR, or a live QR before each code was saved: it can't be tied to one entry.
  if (!access.qrCodeId) {
    throw withCode(new UnauthorizedError('Please scan the store QR code again to enter.'), 'SCAN_AGAIN');
  }
  return access;
}

/** Uses up the QR check: one live QR makes one entry. */
export async function consumeEntryAccess(access, sessionId, now = new Date()) {
  await spendQrCode({ qrCodeId: access.qrCodeId, sessionId, now });
}
