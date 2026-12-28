import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { WIN_LINK_RESEND_GAP_MS } from '@/lib/luckyDraw/constants';
import { customerSmsPaused, messages, sendSms } from './notifier';
import { emailWinnerInsteadOfSms, notifyPendingWinners, winnerCampaignInfo } from './winnerNotifications';
import { claimUrl, newClaimToken, requiresCustomerClaim } from './winnerClaimService';
import { recordAudit } from './auditService';

/*
 * The store's follow-up on a winner's prize link (winners picked from slips, and any winner who was
 * emailed one): send the link
 * again, or free it from the phone it is locked to (a customer with a new phone).
 */

async function ownedPickedWinner(merchantId, winnerId, now) {
  requireObjectId(winnerId, 'Winner not found');
  const winner = await LuckyDrawWinner.findOne({ _id: winnerId, merchantId, hiddenUntilReveal: { $ne: true } }).lean();
  if (!winner) throw new NotFoundError('Winner not found');
  if (!requiresCustomerClaim(winner) && !winner.claimLinkHash) throw new ConflictError('This winner has no prize link. They collect with their claim code.');
  if (winner.supersededAt || winner.workflowStatus === 'rejected') throw new ConflictError('This prize was withdrawn from the winner');
  if (winner.status === 'redeemed') throw new ConflictError('The prize was already handed over');
  if (winner.status === 'expired' || new Date(winner.expiresAt) <= now) throw new ConflictError('The time to claim this prize is over');
  return winner;
}

/** Sends the winner a fresh prize link (the old one stops working): by SMS, or by email while SMS is paused. */
export async function resendWinnerLink(merchantId, winnerId, { account, now = new Date() } = {}) {
  const winner = await ownedPickedWinner(merchantId, winnerId, now);
  if (winner.undoUntil && new Date(winner.undoUntil) > now) throw new ConflictError('The winner is messaged once the undo time is over');
  const byEmail = customerSmsPaused();
  if (byEmail && !winner.customerEmail) {
    throw new ConflictError("Customer messages are paused until WhatsApp messages are set up, and this winner gave no email, so the prize link can't be sent yet.");
  }

  // The first message never went out: try that again.
  if (winner.status === 'pending') {
    await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { notifyLockUntil: null } });
    await notifyPendingWinners({ drawId: winner.drawId, now });
    const after = await LuckyDrawWinner.findById(winner._id).lean();
    if (after.status === 'pending') throw new ConflictError("Couldn't send the message. Please try again in a few minutes.");
    return after;
  }

  if (winner.claimLinkIssuedAt && now.getTime() - new Date(winner.claimLinkIssuedAt).getTime() < WIN_LINK_RESEND_GAP_MS) {
    throw new ConflictError('The link was just sent. Wait a minute before sending it again.');
  }

  const info = await winnerCampaignInfo(winner.campaignId);
  const { token, hash } = newClaimToken();
  try {
    if (byEmail) await emailWinnerInsteadOfSms(winner, info, { token, hash });
    else await sendSms(
      winner.customerPhone,
      messages.winnerClaimLink({
        customerName: winner.customerName,
        campaignName: info.campaignName,
        storeName: winner.storeName,
        rank: winner.rank,
        prizeDescription: winner.prizeDescription,
        link: claimUrl(token),
        expiresAt: winner.expiresAt,
      }),
    );
  } catch (error) {
    console.error('[LuckyDraw] prize link resend failed', String(winner._id), error.message);
    throw new ConflictError("Couldn't send the message. Please try again in a few minutes.");
  }

  const updated = await LuckyDrawWinner.findOneAndUpdate(
    { _id: winner._id },
    {
      $set: { claimLinkHash: hash, claimLinkIssuedAt: now },
      $push: { workflowHistory: { status: winner.workflowStatus || 'selected', note: byEmail ? 'Prize link emailed again' : 'Prize link sent again', at: now, byAccountId: account?._id || null } },
    },
    { returnDocument: 'after' },
  ).lean();
  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: winner.drawId,
    action: 'winner_link_resent',
    actorAccountId: account?._id || null,
    actorRole: account?.role || null,
    targetId: winner._id,
  });
  return updated;
}

/** Frees the prize link from the phone it is locked to, so the winner can open it on another phone. */
export async function resetWinnerPhoneLock(merchantId, winnerId, { account, now = new Date() } = {}) {
  const winner = await ownedPickedWinner(merchantId, winnerId, now);
  if (!winner.claimDeviceHash && !winner.verifyLockedUntil) throw new ConflictError('The prize link is not locked to a phone yet');

  const updated = await LuckyDrawWinner.findOneAndUpdate(
    { _id: winner._id },
    {
      $set: { claimDeviceHash: null, claimDeviceLockedAt: null, verifyFailures: 0, verifyLockedUntil: null, claimOtpRef: null, claimOtpSentAt: null, claimOtpFallback: false },
      $push: { workflowHistory: { status: winner.workflowStatus || 'selected', note: 'Phone lock reset by the store', at: now, byAccountId: account?._id || null } },
    },
    { returnDocument: 'after' },
  ).lean();
  await recordAudit({
    campaignId: winner.campaignId,
    merchantId: winner.merchantId,
    drawId: winner.drawId,
    action: 'winner_link_reset',
    actorAccountId: account?._id || null,
    actorRole: account?.role || null,
    targetId: winner._id,
  });
  return updated;
}
