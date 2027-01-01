import mongoose from 'mongoose';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { assertHandOverAllowed } from './winnerClaimService';

/** The store owner records that a winner collected their prize, from the winners list. */
export async function markWinnerClaimed(merchantId, winnerId, { account, storeId = null, now = new Date() } = {}) {
  requireObjectId(winnerId, 'Winner not found');

  const winner = await LuckyDrawWinner.findOne({ _id: winnerId, merchantId, hiddenUntilReveal: { $ne: true } }).lean();
  if (!winner) throw new NotFoundError('Winner not found');
  if (winner.status === 'redeemed') throw new ConflictError('This prize was already claimed');
  if (winner.status === 'expired' || new Date(winner.expiresAt) <= now) throw new ConflictError('The claim period for this prize has expired');
  if (winner.workflowStatus === 'rejected' || winner.supersededAt) throw new ConflictError('This prize was withdrawn from the winner');
  assertHandOverAllowed(winner);

  const set = { status: 'redeemed', redeemedAt: now, redeemedByAccountId: account._id, workflowStatus: 'prize_delivered' };
  if (storeId) {
    const campaign = await LuckyDrawCampaign.findById(winner.campaignId).select('assignedStores').lean();
    if (!mongoose.isValidObjectId(String(storeId)) || !campaign?.assignedStores?.some((s) => String(s.storeId) === String(storeId))) {
      throw new ValidationError('Choose one of the stores in this draw');
    }
    set.redeemedAtStoreId = storeId;
  }

  const updated = await LuckyDrawWinner.findOneAndUpdate(
    { _id: winner._id, status: { $in: ['pending', 'notified', 'claimed'] }, expiresAt: { $gt: now }, workflowStatus: { $ne: 'rejected' } },
    { $set: set, $push: { workflowHistory: { status: 'prize_delivered', note: 'Marked as claimed', at: now, byAccountId: account._id } } },
    { new: true },
  ).lean();
  if (!updated) throw new ConflictError('This prize was already claimed');
  return updated;
}
