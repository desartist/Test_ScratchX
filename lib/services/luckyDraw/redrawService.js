import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawRedrawRequest from '@/models/luckyDrawRedrawRequestModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { CLAIM_EXPIRY_DAYS, DRAWABLE_ENTRY_FILTER, REPLACEABLE_WINNER_STATUSES } from '@/lib/luckyDraw/constants';
import { uniqueClaimCodes } from './claimCode';
import { cryptoIndex } from './winnerSelection';
import { notifyPendingWinners } from './winnerNotifications';
import { recordAudit } from './auditService';

const DAY_MS = 24 * 60 * 60 * 1000;

function cleanText(value, { required = false, label = 'reason' } = {}) {
  const text = String(value || '').trim();
  if (required && !text) throw new ValidationError(`Give a ${label}`);
  if (text.length > 300) throw new ValidationError(`Keep the ${label} under 300 characters`);
  return text;
}

/**
 * The store owner asks ScratchX to replace a winner they rejected or could not reach. Nothing
 * changes until a Super Admin approves it.
 */
export async function requestReplacement(merchantId, winnerId, { reason, account }) {
  requireObjectId(winnerId, 'Winner not found');
  const text = cleanText(reason, { required: true });
  const winner = await LuckyDrawWinner.findOne({ _id: winnerId, merchantId, hiddenUntilReveal: { $ne: true } }).lean();
  if (!winner) throw new NotFoundError('Winner not found');
  if (winner.supersededAt) throw new ConflictError('This winner has already been replaced');
  if (!REPLACEABLE_WINNER_STATUSES.includes(winner.workflowStatus)) {
    throw new ConflictError('Mark the winner as rejected or unreachable before asking for a replacement');
  }

  let request;
  try {
    request = await LuckyDrawRedrawRequest.create({
      campaignId: winner.campaignId,
      merchantId: winner.merchantId,
      drawId: winner.drawId,
      winnerId: winner._id,
      reason: text,
      requestedByAccountId: account._id,
    });
  } catch (error) {
    if (error?.code === 11000) throw new ConflictError('A replacement for this winner is already waiting for approval');
    throw error;
  }
  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: winner.drawId,
    action: 'redraw_requested',
    actorAccountId: account._id,
    actorRole: account.role,
    targetId: winner._id,
    reason: text,
  });
  return request.toObject();
}

/**
 * Draws a replacement for one winner: a random eligible entry (cryptographically secure) from the
 * same draw whose customer has not won anything in it. The replaced winner's record is kept and
 * marked superseded; the new winner gets the same prize, a new claim code and an SMS.
 */
export async function replaceWinner(winnerId, { account, reason, now = new Date() }) {
  const winner = await LuckyDrawWinner.findById(winnerId).lean();
  if (!winner) throw new NotFoundError('Winner not found');
  if (winner.supersededAt) throw new ConflictError('This winner has already been replaced');
  if (!REPLACEABLE_WINNER_STATUSES.includes(winner.workflowStatus)) throw new ConflictError('Only rejected or unreachable winners can be replaced');
  const draw = await LuckyDraw.findById(winner.drawId).lean();
  if (!draw || draw.status !== 'completed') throw new ConflictError('The draw has not finished');
  const campaign = await LuckyDrawCampaign.findById(winner.campaignId).lean();

  // Anyone who has won in this draw (including replaced winners) is out of the pool.
  const winners = await LuckyDrawWinner.find({ drawId: draw._id }).select('customerPhone').lean();
  const wonPhones = [...new Set(winners.map((w) => w.customerPhone))];
  const pool = await LuckyDrawEntry.find({ drawId: draw._id, ...DRAWABLE_ENTRY_FILTER, customerPhone: { $nin: wonPhones } }).sort({ _id: 1 }).lean();
  if (pool.length === 0) throw new ConflictError('No eligible entries are left to draw a replacement from');
  const entry = pool[cryptoIndex(pool.length)];

  // Claim the old winner first, so two approvals cannot both replace them.
  const claimed = await LuckyDrawWinner.findOneAndUpdate({ _id: winner._id, supersededAt: null }, { $set: { supersededAt: now } }, { new: true }).lean();
  if (!claimed) throw new ConflictError('This winner has already been replaced');

  let replacement;
  try {
    const storeName = (campaign?.assignedStores || []).find((s) => String(s.storeId) === String(entry.storeId))?.storeName || null;
    const [claimCode] = await uniqueClaimCodes(1, { now });
    replacement = await LuckyDrawWinner.create({
      drawId: draw._id,
      campaignId: winner.campaignId,
      merchantId: winner.merchantId,
      rank: winner.rank,
      entryId: entry._id,
      customerName: entry.customerName,
      customerPhone: entry.customerPhone,
      customerEmail: entry.customerEmail || null,
      prizeDescription: winner.prizeDescription,
      prizeValue: winner.prizeValue || 0,
      claimCode,
      expiresAt: new Date(now.getTime() + CLAIM_EXPIRY_DAYS * DAY_MS),
      entryCode: entry.entryCode || null,
      storeId: entry.storeId,
      storeName,
      replacesWinnerId: winner._id,
      workflowStatus: 'selected',
      workflowHistory: [{ status: 'selected', note: `Replacement for ${winner.customerName}`, at: now, byAccountId: account._id }],
    });
  } catch (error) {
    await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { supersededAt: null } });
    throw error;
  }
  await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { supersededByWinnerId: replacement._id } });
  await LuckyDrawEntry.updateOne({ _id: entry._id }, { $set: { status: 'winner' } });

  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: draw._id,
    action: 'winner_replaced',
    actorAccountId: account._id,
    actorRole: account.role,
    targetId: winner._id,
    reason,
    details: { replacementWinnerId: String(replacement._id), rank: winner.rank, poolSize: pool.length },
  });
  try {
    await notifyPendingWinners({ drawId: draw._id, now });
  } catch (error) {
    console.error('[LuckyDraw] replacement winner SMS failed', error.message);
  }
  // Read back after the SMS pass, so the caller sees "contacted" (or "contact pending").
  return LuckyDrawWinner.findById(replacement._id).lean();
}

/** Super Admin approves (a replacement is drawn) or declines a replacement request. */
export async function decideRedrawRequest(requestId, { approve, note = '', account, now = new Date() }) {
  requireObjectId(requestId, 'Request not found');
  const text = cleanText(note, { required: !approve, label: approve ? 'note' : 'reason for declining' });
  const request = await LuckyDrawRedrawRequest.findOneAndUpdate(
    { _id: requestId, status: 'pending' },
    { $set: { status: approve ? 'approved' : 'declined', decidedByAccountId: account._id, decidedAt: now, decisionNote: text || null } },
    { new: true },
  ).lean();
  if (!request) {
    const exists = await LuckyDrawRedrawRequest.exists({ _id: requestId });
    throw exists ? new ConflictError('This request has already been decided') : new NotFoundError('Request not found');
  }

  const base = { campaignId: request.campaignId, merchantId: request.merchantId, drawId: request.drawId, actorAccountId: account._id, actorRole: account.role, targetId: request.winnerId };
  if (!approve) {
    await recordAudit({ ...base, action: 'redraw_declined', reason: text });
    return { request, replacement: null };
  }

  let replacement;
  try {
    replacement = await replaceWinner(request.winnerId, { account, reason: request.reason, now });
  } catch (error) {
    // Put the request back so it can be decided again once the problem is fixed.
    await LuckyDrawRedrawRequest.updateOne({ _id: request._id }, { $set: { status: 'pending', decidedByAccountId: null, decidedAt: null, decisionNote: null } });
    throw error;
  }
  const done = await LuckyDrawRedrawRequest.findByIdAndUpdate(request._id, { $set: { replacementWinnerId: replacement._id } }, { new: true }).lean();
  await recordAudit({ ...base, action: 'redraw_approved', reason: text || request.reason, details: { replacementWinnerId: String(replacement._id) } });
  return { request: done, replacement };
}

/** Replacement requests for the Super Admin queue (pending first), or one merchant's own. */
export async function listRedrawRequests({ status = null, merchantId = null, campaignId = null, limit = 100 } = {}) {
  const filter = {};
  if (status) filter.status = status;
  if (merchantId) filter.merchantId = merchantId;
  if (campaignId) filter.campaignId = campaignId;
  const requests = await LuckyDrawRedrawRequest.find(filter).sort({ status: -1, createdAt: -1 }).limit(Math.min(Number(limit) || 100, 500)).lean();
  const [winners, campaigns] = await Promise.all([
    LuckyDrawWinner.find({ _id: { $in: requests.map((r) => r.winnerId) } }).select('customerName customerPhone rank prizeDescription workflowStatus entryCode').lean(),
    LuckyDrawCampaign.find({ _id: { $in: requests.map((r) => r.campaignId) } }).select('name merchantId').lean(),
  ]);
  const winnerById = new Map(winners.map((w) => [String(w._id), w]));
  const campaignById = new Map(campaigns.map((c) => [String(c._id), c]));
  return requests.map((r) => {
    const w = winnerById.get(String(r.winnerId));
    return {
      ...r,
      campaignName: campaignById.get(String(r.campaignId))?.name || '',
      winner: w ? { name: w.customerName, phoneEnding: String(w.customerPhone).slice(-4), rank: w.rank, prizeDescription: w.prizeDescription, workflowStatus: w.workflowStatus, entryCode: w.entryCode } : null,
    };
  });
}
