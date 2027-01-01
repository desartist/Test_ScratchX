import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { emailOncePerCustomer } from './oncePerCustomer';
import { sendEmail } from './notifier';

/**
 * "The winners have been announced": one email to every customer who gave an email and did not win,
 * sent by the Lucky Draw cron once ALL prizes are public (the draw is completed and, for a live
 * reveal, the last prize was revealed).
 *
 * Nobody who won in this draw gets it, by mobile number or by email (a family sharing one inbox is
 * not told both), including winners later replaced. Only for results from the last 2 days, so old
 * draws are never emailed about.
 */
const LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000;

export async function sendResultEmails({ now = new Date(), limit = 200 } = {}) {
  const draws = await LuckyDraw.find({
    status: 'completed',
    'reveal.completedAt': { $gte: new Date(now.getTime() - LOOKBACK_MS), $lte: now },
    winnerCount: { $gt: 0 },
  })
    .sort({ 'reveal.completedAt': 1 })
    .lean();

  let sent = 0;
  let left = limit;
  for (const draw of draws) {
    if (left <= 0) break;
    const [campaign, winners] = await Promise.all([
      LuckyDrawCampaign.findOne({ _id: draw.campaignId, status: { $nin: ['draft', 'cancelled', 'suspended'] } }).select('name assignedStores.storeId assignedStores.storeName').lean(),
      LuckyDrawWinner.find({ drawId: draw._id }).select('customerPhone customerEmail hiddenUntilReveal').lean(),
    ]);
    if (!campaign || !winners.length || winners.some((w) => w.hiddenUntilReveal)) continue;

    const result = await emailOncePerCustomer({
      field: 'resultEmail',
      key: 'results',
      drawId: draw._id,
      match: { customerPhone: { $nin: winners.map((w) => w.customerPhone) }, customerEmail: { $nin: winners.map((w) => w.customerEmail).filter(Boolean) } },
      limit: left,
      now,
      send: (lead) =>
        sendEmail(lead.customerEmail, 'luckyDrawNonWinner', {
          campaignId: campaign._id,
          campaignName: campaign.name,
          customerName: lead.customerName,
          storeName: (campaign.assignedStores || []).find((s) => String(s.storeId) === String(lead.storeId))?.storeName || null,
        }),
    });
    sent += result.sent;
    left -= result.tried;
  }
  return { sent };
}
