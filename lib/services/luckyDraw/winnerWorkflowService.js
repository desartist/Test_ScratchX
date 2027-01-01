import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { WINNER_WORKFLOW_STATUSES } from '@/lib/luckyDraw/constants';
import { recordAudit } from './auditService';
import { assertHandOverAllowed } from './winnerClaimService';

/**
 * The owner records where they are with a winner: contacted, verifying, confirmed, prize delivered,
 * rejected or unreachable. Every change is kept in workflowHistory with who made it and an optional
 * note; nothing is ever overwritten.
 *
 * "Prize delivered" also uses up the claim code (like Mark as claimed), so it can't be redeemed again.
 * "Rejected" withdraws the prize: its claim code stops working. Replacing a rejected winner is an
 * admin-approved redraw (not done here).
 */
export async function updateWinnerWorkflow(merchantId, winnerId, { status, note = '', account, now = new Date() }) {
  requireObjectId(winnerId, 'Winner not found');
  if (!WINNER_WORKFLOW_STATUSES.includes(status) || status === 'selected') {
    throw new ValidationError('Choose a status for this winner');
  }
  const text = String(note || '').trim();
  if (text.length > 300) throw new ValidationError('Keep the note under 300 characters');
  if (status === 'rejected' && !text) throw new ValidationError('Say why this winner is rejected');

  const winner = await LuckyDrawWinner.findOne({ _id: winnerId, merchantId, hiddenUntilReveal: { $ne: true } }).lean();
  if (!winner) throw new NotFoundError('Winner not found');
  if (winner.supersededAt) throw new ConflictError('This winner was replaced, so their status can no longer change');
  if (winner.workflowStatus === status) throw new ConflictError('The winner already has this status');
  if (winner.workflowStatus === 'prize_delivered' && status !== 'prize_delivered') {
    throw new ConflictError('The prize was already delivered');
  }
  if (status === 'prize_delivered') {
    if (winner.workflowStatus === 'rejected') throw new ConflictError('This winner was rejected');
    assertHandOverAllowed(winner);
    if (winner.status === 'expired' || (winner.status !== 'redeemed' && new Date(winner.expiresAt) <= now)) {
      throw new ConflictError('The claim period for this prize has expired');
    }
  }

  const set = { workflowStatus: status };
  // Delivering the prize uses up the claim code.
  if (status === 'prize_delivered' && winner.status !== 'redeemed') {
    Object.assign(set, { status: 'redeemed', redeemedAt: now, redeemedByAccountId: account._id });
  }

  // Matching on the old status stops two people changing the same winner at once.
  const updated = await LuckyDrawWinner.findOneAndUpdate(
    // Winners saved before the workflow existed have no workflowStatus at all.
    { _id: winner._id, workflowStatus: winner.workflowStatus || { $in: [null, 'selected'] }, status: winner.status },
    { $set: set, $push: { workflowHistory: { status, note: text, at: now, byAccountId: account._id } } },
    { new: true },
  ).lean();
  if (!updated) throw new ConflictError('This winner was just updated. Refresh to see the latest.');
  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: winner.drawId,
    action: 'winner_status_changed',
    actorAccountId: account._id,
    actorRole: account.role,
    targetId: winner._id,
    reason: text || null,
    details: { from: winner.workflowStatus || 'selected', to: status },
  });
  return updated;
}
