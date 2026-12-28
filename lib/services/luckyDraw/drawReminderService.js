import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';
import { REMINDER_FROM_HOUR, istDay, reminderOpensAt } from '@/lib/luckyDraw/display';
import { ticketUrl } from '@/lib/luckyDraw/ticketLink';
import { emailOncePerCustomer } from './oncePerCustomer';
import { sendEmail } from './notifier';

/**
 * "The wait is almost over!": one email per customer, the day before the draw, with all their tickets.
 *
 * Sent by the Lucky Draw cron from 10:00 on the day before (India time), never between 21:00 and
 * 10:00. If the cron missed that day, it still goes on the draw day as long as the draw is ahead.
 * Not sent for draws that ran, started or were cancelled, nor to customers who entered after 10:00
 * the day before (their ticket email doesn't promise one). A draw that moves gets a new reminder.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const UNTIL_HOUR = 21;
const MAX_CODES = 6;

const istHour = (date) => new Date(date.getTime() + 5.5 * HOUR).getUTCHours();

/** Sends the reminders that are due, at most `limit` customers a run (the cron runs every few minutes). */
export async function sendDrawReminders({ now = new Date(), limit = 200 } = {}) {
  const hour = istHour(now);
  if (hour < REMINDER_FROM_HOUR || hour >= UNTIL_HOUR) return { sent: 0 };

  const draws = await LuckyDraw.find({
    status: 'scheduled',
    drawDate: { $gt: now, $lte: new Date(now.getTime() + 2 * DAY) },
    'picking.startedAt': null,
    'reveal.startedAt': null,
  })
    .sort({ drawDate: 1 })
    .lean();

  let sent = 0;
  let left = limit;
  for (const draw of draws) {
    const opensAt = reminderOpensAt(draw.drawDate);
    if (left <= 0) break;
    if (now < opensAt) continue;
    const campaign = await LuckyDrawCampaign.findOne({ _id: draw.campaignId, status: { $nin: ['draft', 'cancelled', 'suspended'] } })
      .select('name assignedStores.storeId assignedStores.storeName')
      .lean();
    if (!campaign) continue;

    const result = await emailOncePerCustomer({
      field: 'drawReminder',
      key: istDay(draw.drawDate),
      drawId: draw._id,
      match: { createdAt: { $lt: opensAt } },
      limit: left,
      now,
      send: async (lead) => {
        const entries = await LuckyDrawEntry.find({ drawId: draw._id, customerPhone: lead.customerPhone, ...DRAWABLE_ENTRY_FILTER }).sort({ createdAt: -1 }).select('entryCode entryNumber').lean();
        const codes = entries.map((e) => e.entryCode || `#${e.entryNumber}`);
        const store = (campaign.assignedStores || []).find((s) => String(s.storeId) === String(lead.storeId));
        return sendEmail(lead.customerEmail, 'luckyDrawReminder', {
          campaignId: campaign._id,
          campaignName: campaign.name,
          customerName: lead.customerName,
          storeName: store?.storeName || null,
          drawDate: draw.drawDate,
          entryCodes: codes.slice(0, MAX_CODES),
          moreEntries: Math.max(0, codes.length - MAX_CODES),
          ticketUrl: ticketUrl({ campaignId: campaign._id, entryId: lead._id }),
        });
      },
    });
    sent += result.sent;
    left -= result.tried;
  }
  return { sent };
}
