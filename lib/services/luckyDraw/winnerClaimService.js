import crypto from 'crypto';
import Account from '@/models/accountModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, TooManyRequestsError, ValidationError } from '@/lib/errors';
import { prizeLevelLabel } from '@/lib/luckyDraw/display';
import { toSocialLinkList } from '@/lib/brandLinks';
import { WIN_VERIFY_LOCK_MS, WIN_VERIFY_MAX_FAILURES } from '@/lib/luckyDraw/constants';
import { OTP_DEAD_REASONS, VoixtError, describeVoixtError, sendWhatsAppOtp, verifyWhatsAppOtp, whatsappOtpEnabled } from '@/lib/whatsapp/voixt';
import { recordAudit } from './auditService';

/*
 * The winner's prize page (physical draws picked from slips): the message to the winner carries a
 * secret link. Opening it asks the winner to confirm their mobile: with a 6-digit code sent to it on
 * WhatsApp (Voixt), or, when WhatsApp is not set up or the code could not be sent, the last 4 digits
 * of the number. The first phone that confirms is locked in (an httpOnly device cookie), so a
 * forwarded link is useless on another phone. There the customer accepts the terms and taps Claim; the store hands the
 * prize over only after that (assertHandOverAllowed).
 */

export const WIN_DEVICE_COOKIE = 'ld_win_dev';
export const WIN_DEVICE_COOKIE_PATH = '/api/customer/lucky-draw/win';
export const WIN_DEVICE_TTL_SECONDS = 60 * 24 * 60 * 60;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{40,64}$/;
const DEVICE_FORMAT = /^[A-Za-z0-9_-]{24,64}$/;
const BAD_LINK = 'This prize link is not valid. Open the link exactly as it was sent to you.';
const LOCKED_ELSEWHERE = 'This prize link is already open on another phone. Ask the store for help.';

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
export const WIN_CODE_RESEND_MS = 30 * 1000;

/** How this winner confirms their mobile: a WhatsApp code, or the last 4 digits (the fallback). */
const confirmMethod = (winner) => (whatsappOtpEnabled() && !winner.claimOtpFallback ? 'whatsapp' : 'last4');

/** Winners picked from slips in the shop must claim on their phone before the store hands the prize over. */
export const requiresCustomerClaim = (winner) => typeof winner?.slotIndex === 'number';

/** A fresh secret link token and the hash to store. */
export function newClaimToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

/** The full link sent to the winner. */
export function claimUrl(token) {
  const base = String(process.env.APP_URL || process.env.NEXT_PUBLIC_CLIENT_URL || '').replace(/\/$/, '');
  return `${base}/lucky-draw/win/${token}`;
}

export const newDeviceId = () => crypto.randomBytes(24).toString('base64url');
export const validDeviceId = (value) => (DEVICE_FORMAT.test(String(value || '')) ? String(value) : null);

/** Store side: refuses to hand over a picked prize the customer has not claimed yet. */
export function assertHandOverAllowed(winner) {
  if (requiresCustomerClaim(winner) && !['claimed', 'redeemed'].includes(winner.status)) {
    throw new ConflictError("The customer hasn't claimed this prize yet. Ask them to open the prize link sent to their phone and tap Claim.");
  }
}

function lockedElsewhere() {
  const error = new ConflictError(LOCKED_ELSEWHERE);
  error.code = 'LOCKED_ELSEWHERE';
  return error;
}

async function winnerForToken(token) {
  if (!TOKEN_FORMAT.test(String(token || ''))) throw new NotFoundError(BAD_LINK);
  const winner = await LuckyDrawWinner.findOne({ claimLinkHash: sha256(token) }).lean();
  if (!winner) throw new NotFoundError(BAD_LINK);
  return winner;
}

/** Where the prize stands, from the customer's side. */
function stateOf(winner, now) {
  if (winner.supersededAt || winner.workflowStatus === 'rejected') return 'withdrawn';
  if (winner.status === 'redeemed') return 'collected';
  if (winner.status === 'expired' || new Date(winner.expiresAt) <= now) return 'expired';
  if (winner.status === 'claimed') return 'claimed';
  return 'won';
}

async function storeOf(winner) {
  const campaign = await LuckyDrawCampaign.findById(winner.campaignId).select('name assignedStores prizeTiers merchantId').lean();
  const store = (campaign?.assignedStores || []).find((s) => String(s.storeId) === String(winner.storeId)) || campaign?.assignedStores?.[0] || null;
  return {
    campaign,
    store: {
      name: store?.storeName || winner.storeName || 'the store',
      location: [store?.city, store?.state].filter(Boolean).join(', ') || null,
    },
  };
}

/** Before the phone is confirmed: only enough to show whose store the link is from. */
async function lockedView(winner, { elsewhere }) {
  const { campaign, store } = await storeOf(winner);
  return { verified: false, lockedElsewhere: elsewhere, method: confirmMethod(winner), store, campaignName: campaign?.name || 'Lucky Draw' };
}

/** Everything the winner sees once their phone is confirmed. */
async function fullView(winner, now) {
  const { campaign, store } = await storeOf(winner);
  const merchant = campaign ? await Account.findById(campaign.merchantId).select('socialLinks').lean() : null;
  const tier = (campaign?.prizeTiers || []).find((t) => t.rank === winner.rank);
  const state = stateOf(winner, now);
  const digits = String(winner.customerPhone || '');
  return {
    verified: true,
    state,
    store,
    socialLinks: toSocialLinkList(merchant?.socialLinks),
    campaignId: String(winner.campaignId),
    campaignName: campaign?.name || 'Lucky Draw',
    customerName: winner.customerName,
    maskedPhone: digits.length >= 4 ? `XXXXXX${digits.slice(-4)}` : '',
    entryCode: winner.entryCode,
    prize: {
      rank: winner.rank,
      label: prizeLevelLabel(winner.rank),
      description: winner.prizeDescription,
      value: winner.prizeValue || 0,
      imageUrl: tier?.imageUrl || null,
    },
    wonAt: winner.createdAt,
    expiresAt: winner.expiresAt,
    claimedAt: winner.claimedAt || null,
    redeemedAt: winner.redeemedAt || null,
    // The claim code is shown at the counter only after the customer has claimed.
    claimCode: ['claimed', 'collected'].includes(state) ? winner.claimCode : null,
  };
}

const deviceMatches = (winner, deviceId) => !!deviceId && !!winner.claimDeviceHash && winner.claimDeviceHash === sha256(deviceId);

/** Opening the link: the full prize card on the phone that confirmed it, otherwise the confirm step. */
export async function openWinnerLink({ token, deviceId = null, now = new Date() }) {
  const winner = await winnerForToken(token);
  if (deviceMatches(winner, deviceId)) return fullView(winner, now);
  return lockedView(winner, { elsewhere: !!winner.claimDeviceHash });
}

/**
 * Sends a 6-digit code to the winner's mobile on WhatsApp. If it can't be sent, the page falls back
 * to the last 4 digits (answers { method: 'last4' }).
 */
export async function sendWinnerCode({ token, deviceId, now = new Date() }) {
  const winner = await winnerForToken(token);
  if (deviceMatches(winner, deviceId)) return { method: 'whatsapp', verified: true };
  if (winner.claimDeviceHash) throw lockedElsewhere();
  if (confirmMethod(winner) !== 'whatsapp') return { method: 'last4' };
  if (stateOf(winner, now) !== 'won' && stateOf(winner, now) !== 'claimed') throw new ConflictError('This prize can no longer be opened. Please contact the store.');

  if (winner.claimOtpSentAt && now.getTime() - new Date(winner.claimOtpSentAt).getTime() < WIN_CODE_RESEND_MS) {
    const wait = Math.ceil((WIN_CODE_RESEND_MS - (now.getTime() - new Date(winner.claimOtpSentAt).getTime())) / 1000);
    throw new TooManyRequestsError(`Please wait ${wait} seconds before asking for a new code.`, wait);
  }
  try {
    const sent = await sendWhatsAppOtp({ phone: winner.customerPhone, reference: `win:${winner._id}`, expirySeconds: 600, maxAttempts: WIN_VERIFY_MAX_FAILURES });
    await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { claimOtpRef: sent.otpId, claimOtpSentAt: now } });
    return { method: 'whatsapp', sent: true, resendInSeconds: WIN_CODE_RESEND_MS / 1000 };
  } catch (error) {
    if (!(error instanceof VoixtError)) throw error;
    if (error.rateLimited) {
      const wait = error.retryAfterSeconds || WIN_CODE_RESEND_MS / 1000;
      throw new TooManyRequestsError(`Please wait ${wait} seconds before asking for a new code.`, wait);
    }
    console.error('[LuckyDraw] winner WhatsApp code failed:', describeVoixtError(error));
    await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { claimOtpFallback: true } });
    return { method: 'last4', fallback: true };
  }
}

/** Locks the prize link to this phone. Only the first phone gets in. */
async function lockToDevice(winner, deviceId, now) {
  const locked = await LuckyDrawWinner.findOneAndUpdate(
    { _id: winner._id, claimDeviceHash: null },
    { $set: { claimDeviceHash: sha256(deviceId), claimDeviceLockedAt: now, verifyFailures: 0, verifyLockedUntil: null } },
    { returnDocument: 'after' },
  ).lean();
  if (!locked) throw lockedElsewhere();
  return fullView(locked, now);
}

/** The WhatsApp code the winner typed: Voixt checks it. */
async function verifyWinnerCode(winner, code, deviceId, now) {
  const typed = String(code || '').replace(/\D/g, '');
  if (typed.length !== 6) throw new ValidationError('Enter the 6-digit code we sent on WhatsApp.');
  if (!winner.claimOtpRef) throw withReason(new ValidationError('Tap "Send code" to get your code on WhatsApp.'), 'CODE_EXPIRED');
  let result;
  try {
    result = await verifyWhatsAppOtp({ otpId: winner.claimOtpRef, code: typed });
  } catch (error) {
    if (error instanceof VoixtError && OTP_DEAD_REASONS.includes(error.code)) result = { valid: false, reason: error.code };
    else throw new ConflictError("We couldn't check the code right now. Please try again.");
  }
  if (result.valid) return lockToDevice(winner, deviceId, now);
  if (result.reason === 'MISMATCH' && result.attemptsRemaining !== 0) {
    const left = result.attemptsRemaining;
    throw new ValidationError(`That code is wrong.${left ? ` ${left} ${left === 1 ? 'try' : 'tries'} left.` : ''}`);
  }
  await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { claimOtpRef: null } });
  throw withReason(new ValidationError('That code has expired. Tap "Send a new code".'), 'CODE_EXPIRED');
}

function withReason(error, code) {
  error.code = code;
  return error;
}

/**
 * The customer confirms their mobile: the WhatsApp code (`code`), or the last 4 digits (`last4`,
 * only when WhatsApp is not set up or the code could not be sent). Right: this phone is locked in.
 */
export async function verifyWinnerLink({ token, last4, code, deviceId, now = new Date() }) {
  const winner = await winnerForToken(token);
  if (deviceMatches(winner, deviceId)) return fullView(winner, now);
  if (winner.claimDeviceHash) throw lockedElsewhere();
  if (!deviceId) throw new ValidationError('Please allow cookies on this page and try again.');

  if (confirmMethod(winner) === 'whatsapp') return verifyWinnerCode(winner, code, deviceId, now);

  if (winner.verifyLockedUntil && new Date(winner.verifyLockedUntil) > now) {
    const minutes = Math.ceil((new Date(winner.verifyLockedUntil).getTime() - now.getTime()) / 60000);
    throw new TooManyRequestsError(`Too many wrong tries. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, minutes * 60);
  }

  const typed = String(last4 || '').replace(/\D/g, '');
  if (typed.length !== 4) throw new ValidationError('Enter the last 4 digits of your mobile number.');

  const expected = String(winner.customerPhone || '').slice(-4);
  const match = expected.length === 4 && crypto.timingSafeEqual(Buffer.from(typed), Buffer.from(expected));
  if (!match) {
    const failures = (winner.verifyFailures || 0) + 1;
    if (failures >= WIN_VERIFY_MAX_FAILURES) {
      await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { verifyFailures: 0, verifyLockedUntil: new Date(now.getTime() + WIN_VERIFY_LOCK_MS) } });
      throw new TooManyRequestsError(`Too many wrong tries. Please try again in ${Math.round(WIN_VERIFY_LOCK_MS / 60000)} minutes.`, WIN_VERIFY_LOCK_MS / 1000);
    }
    await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { verifyFailures: failures } });
    const left = WIN_VERIFY_MAX_FAILURES - failures;
    throw new ValidationError(`Those digits don't match the mobile number you entered with. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
  }

  // Only the first phone gets in: matching on "no phone yet" settles two phones confirming at once.
  return lockToDevice(winner, deviceId, now);
}

/** The customer accepts the terms and claims the prize. Calling it again shows the claimed card. */
export async function claimWinnerPrize({ token, deviceId, acceptTerms, now = new Date() }) {
  const winner = await winnerForToken(token);
  if (!deviceMatches(winner, deviceId)) throw winner.claimDeviceHash ? lockedElsewhere() : new ConflictError('Confirm your mobile number first.');

  const state = stateOf(winner, now);
  if (state === 'claimed' || state === 'collected') return fullView(winner, now);
  if (state === 'withdrawn') throw new ConflictError('This prize is no longer available. Please contact the store.');
  if (state === 'expired') throw new ConflictError('The time to claim this prize is over. Please contact the store.');
  if (acceptTerms !== true) throw new ValidationError('Please accept the terms and conditions to claim your prize.');

  const set = { status: 'claimed', claimedAt: now, termsAcceptedAt: now };
  const moveWorkflow = ['selected', 'contact_pending', 'contacted', 'verification_pending', null, undefined].includes(winner.workflowStatus);
  if (moveWorkflow) set.workflowStatus = 'confirmed';
  const claimed = await LuckyDrawWinner.findOneAndUpdate(
    { _id: winner._id, status: { $in: ['pending', 'notified'] }, expiresAt: { $gt: now }, supersededAt: null, workflowStatus: { $ne: 'rejected' } },
    { $set: set, $push: { workflowHistory: { status: moveWorkflow ? 'confirmed' : winner.workflowStatus, note: 'Customer claimed the prize and accepted the terms', at: now, byAccountId: null } } },
    { returnDocument: 'after' },
  ).lean();
  if (!claimed) {
    const fresh = await LuckyDrawWinner.findById(winner._id).lean();
    if (fresh && ['claimed', 'redeemed'].includes(fresh.status)) return fullView(fresh, now);
    throw new ConflictError('This prize can no longer be claimed. Please contact the store.');
  }

  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: winner.drawId,
    action: 'winner_claimed',
    targetId: winner._id,
    details: { rank: winner.rank, entryCode: winner.entryCode },
  });
  return fullView(claimed, now);
}
