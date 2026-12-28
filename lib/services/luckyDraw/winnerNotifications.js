import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { sendSms, sendEmail, messages, customerSmsPaused } from './notifier';
import { claimUrl, newClaimToken, requiresCustomerClaim } from './winnerClaimService';

const NOTIFY_LOCK_MS = 2 * 60 * 1000;
const canLink = () => /^https?:\/\//.test(claimUrl(''));

/** A campaign's name and the stores a prize can be collected at, for the winner messages. */
export async function winnerCampaignInfo(campaignId) {
  const campaign = await LuckyDrawCampaign.findById(campaignId).select('name assignedStores').lean();
  return {
    campaignName: campaign?.name || 'the Lucky Draw',
    collectAt: (campaign?.assignedStores || []).filter((s) => s.status === 'active').map((s) => (s.city ? `${s.storeName}, ${s.city}` : s.storeName)),
  };
}

/** Emails a winner. `link`: the prize link itself; `claimOnPhone`: the link went to the phone instead. */
export function emailWinner(winner, { campaignName, collectAt, link = null, claimOnPhone = false }) {
  return sendEmail(winner.customerEmail, 'luckyDrawWinner', {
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
    claimLink: link,
    claimOnPhone,
  });
}

/**
 * Emails a winner while customer SMS is paused: the email is then the only message, so it carries the
 * prize link too (opening it still needs the code sent to the winner's own mobile). Throws when it
 * was not sent.
 */
export async function emailWinnerInsteadOfSms(winner, info, claimLink) {
  const link = claimLink ? claimUrl(claimLink.token) : null;
  if (link && !/^https?:\/\//.test(link)) throw new Error('APP_URL is not set, so the prize link cannot be emailed');
  const result = await emailWinner(winner, { ...info, link });
  if (!result?.success) throw new Error(result?.error || 'Email not sent');
}

/**
 * Tells every pending, unexpired winner (optionally only those of one draw): by SMS, plus an email
 * when they gave one; while customer SMS is paused, by email only.
 * A failed message never throws: the winner stays `pending` so the cron retries.
 */
export async function notifyPendingWinners({ drawId = null, now = new Date(), limit = 200 } = {}) {
  const byEmail = customerSmsPaused();
  // Live reveal winners are texted only once their prize has been revealed.
  // Replaced winners are never texted (their prize went to someone else).
  // Physical draw picks wait out their undo window first.
  const filter = { status: 'pending', expiresAt: { $gt: now }, hiddenUntilReveal: { $ne: true }, supersededAt: null, undoUntil: { $not: { $gt: now } } };
  if (drawId) filter.drawId = drawId;
  // Customer SMS paused: winners without an email stay pending (not "failed") and are messaged once it is back on.
  if (byEmail) filter.customerEmail = { $nin: [null, ''] };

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
      if (!campaigns.has(key)) campaigns.set(key, await winnerCampaignInfo(winner.campaignId));
      const info = campaigns.get(key);
      const { campaignName } = info;

      // A fresh secret prize link with every message (only its hash is kept): in every winner email, and by
      // SMS for winners picked from slips (the others' SMS has the claim code). A slip winner can't do
      // without it; the others' email falls back to the claim code when APP_URL is not set.
      const claimLink = requiresCustomerClaim(winner) || (byEmail && canLink()) ? newClaimToken() : null;
      if (byEmail) await emailWinnerInsteadOfSms(winner, info, claimLink);
      else await sendSms(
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
      // The follow-up moves on from "selected" / "contact pending" once the message has gone.
      if (['selected', 'contact_pending'].includes(winner.workflowStatus || 'selected')) {
        winner.workflowStatus = 'contacted';
        winner.workflowHistory.push({ status: 'contacted', note: byEmail ? 'Winner email sent' : 'Winner SMS sent', at: now, byAccountId: null });
      }
      await winner.save();
      sent += 1;
      // Email goes with the first successful SMS only, so the cron's SMS retries never repeat it.
      // The prize link went to the phone; the email tells them to use it.
      if (!byEmail && winner.customerEmail) await emailWinner(winner, { ...info, claimOnPhone: !!claimLink });
    } catch (error) {
      failed += 1;
      console.error(`[LuckyDraw] winner ${byEmail ? 'email' : 'SMS'} failed`, String(winner._id), error.message);
      // Free the winner for the next retry straight away.
      await LuckyDrawWinner.updateOne({ _id: winner._id }, { $set: { notifyLockUntil: null } }).catch(() => {});
      // Shows the owner this winner still needs contacting (the cron keeps retrying).
      await LuckyDrawWinner.updateOne(
        { _id: winner._id, workflowStatus: { $in: ['selected', null] } },
        { $set: { workflowStatus: 'contact_pending' }, $push: { workflowHistory: { status: 'contact_pending', note: byEmail ? 'Winner email failed' : 'Winner SMS failed', at: now, byAccountId: null } } },
      ).catch(() => {});
    }
  }

  return { sent, failed };
}
