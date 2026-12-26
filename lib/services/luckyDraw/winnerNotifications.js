import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { sendSms, sendEmail, messages, customerSmsPaused } from './notifier';
import { claimUrl, newClaimToken, requiresCustomerClaim } from './winnerClaimService';

const NOTIFY_LOCK_MS = 2 * 60 * 1000;

/**
 * Texts every pending, unexpired winner (optionally only those of one draw).
 * A failed SMS never throws: the winner stays `pending` so the cron retries.
 */
export async function notifyPendingWinners({ drawId = null, now = new Date(), limit = 200 } = {}) {
  // Customer SMS paused: winners stay pending (not "failed") and are messaged once it is back on.
  if (customerSmsPaused()) return { sent: 0, failed: 0, paused: true };
  // Live reveal winners are texted only once their prize has been revealed.
  // Replaced winners are never texted (their prize went to someone else).
  // Physical draw picks wait out their undo window first.
  const filter = { status: 'pending', expiresAt: { $gt: now }, hiddenUntilReveal: { $ne: true }, supersededAt: null, undoUntil: { $not: { $gt: now } } };
  if (drawId) filter.drawId = drawId;

  const winners = await LuckyDrawWinner.find(filter).sort({ createdAt: 1 }).limit(limit);
  // Name and the stores a prize can be collected at, per campaign.
  const campaigns = new Map();
  let sent = 0;
  let failed = 0;

  for (const winner of winners) {
    // Take a short lock first: the pick screen, the draw page and the cron can all run this pass
    // at once, and each winner must get one message.
    const locked = await LuckyDrawWinner.updateOne(
      { _id: winner._id, status: 'pending', $or: [{ notifyLockUntil: null }, { notifyLockUntil: { $lte: now } }] },
      { $set: { notifyLockUntil: new Date(now.getTime() + NOTIFY_LOCK_MS) } },
    );
    if (!locked.modifiedCount) continue;
    try {
      const key = String(winner.campaignId);
      if (!campaigns.has(key)) {
        const campaign = await LuckyDrawCampaign.findById(winner.campaignId).select('name assignedStores').lean();
        campaigns.set(key, {
          name: campaign?.name || 'the Lucky Draw',
          collectAt: (campaign?.assignedStores || []).filter((s) => s.status === 'active').map((s) => (s.city ? `${s.storeName}, ${s.city}` : s.storeName)),
        });
      }
      const { name: campaignName, collectAt } = campaigns.get(key);

      // Winners picked from slips get a fresh secret prize link with every message (only its hash is kept).
      const claimLink = requiresCustomerClaim(winner) ? newClaimToken() : null;
      await sendSms(
        winner.customerPhone,
        claimLink
          ? messages.winnerClaimLink({
              customerName: winner.customerName,
              campaignName,
              storeName: winner.storeName,
              rank: winner.rank,
              prizeDescription: winner.prizeDescription,
              link: claimUrl(claimLink.token),
              expiresAt: winner.expiresAt,
            })
          : messages.winner({
              campaignName,
              rank: winner.rank,
              prizeDescription: winner.prizeDescription,
              claimCode: winner.claimCode,
              expiresAt: winner.expiresAt,
            }),
      );
      if (claimLink) {
        winner.claimLinkHash = claimLink.hash;
        winner.claimLinkIssuedAt = now;
      }

      winner.status = 'notified';
      winner.notifiedAt = now;
      winner.notifyLockUntil = null;
      // The follow-up moves on from "selected" / "contact pending" once the SMS has gone.
      if (['selected', 'contact_pending'].includes(winner.workflowStatus || 'selected')) {
        winner.workflowStatus = 'contacted';
        winner.workflowHistory.push({ status: 'contacted', note: 'Winner SMS sent', at: now, byAccountId: null });
      }
      await winner.save();
      sent += 1;
      // Email goes with the first successful SMS only, so the cron's SMS retries never repeat it.
      if (winner.customerEmail) {
        await sendEmail(winner.customerEmail, 'luckyDrawWinner', {
          campaignName,
          rank: winner.rank,
          prizeDescription: winner.prizeDescription,
          prizeValue: winner.prizeValue,
          claimCode: winner.claimCode,
          expiresAt: winner.expiresAt,
          customerName: winner.customerName,
          entryCode: winner.entryCode,
          storeName: winner.storeName,
          campaignId: winner.campaignId,
          collectAt,
          // The prize link goes to the phone only; the email tells them to use it.
          claimOnPhone: !!claimLink,
        });
      }
    } catch (error) {
      failed += 1;
      console.error('[LuckyDraw] winner SMS failed', String(winner._id), error.message);
      // Free the winner for the next retry straight away.
      await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { notifyLockUntil: null } }).catch(() => {});
      // Shows the owner this winner still needs contacting (the cron keeps retrying the SMS).
      await LuckyDrawWinner.updateOne(
        { _id: winner._id, workflowStatus: { $in: ['selected', null] } },
        { $set: { workflowStatus: 'contact_pending' }, $push: { workflowHistory: { status: 'contact_pending', note: 'Winner SMS failed', at: now, byAccountId: null } } },
      ).catch(() => {});
    }
  }

  return { sent, failed };
}
