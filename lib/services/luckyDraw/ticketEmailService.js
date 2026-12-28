import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';
import { ticketUrl } from '@/lib/luckyDraw/ticketLink';
import { sendEmail } from './notifier';

/**
 * The ticket email of one entry: sent right after the entry (entryService.confirmEntry) and, when
 * that failed, again by the Lucky Draw cron. `entry.ticketEmail` keeps { status, tries, at }:
 *
 *   sending  being sent now (or the server stopped half way: tried again after RETRY_AFTER_MS)
 *   sent     handed to the mail server
 *   failed   tried again up to MAX_TICKET_EMAIL_TRIES in all, until the draw runs
 */
export const MAX_TICKET_EMAIL_TRIES = 3;
const RETRY_AFTER_MS = 10 * 60 * 1000;
const RETRY_BATCH = 10;
const MAX_LISTED_TICKETS = 6;
// The ticket screen waits for the email at most this long; the email itself carries on.
const MAX_WAIT_MS = 5000;

/** This customer's tickets in the draw, newest first, for "You now have 3 entries". Never throws. */
async function ticketsInDraw({ drawId, customerPhone }) {
  try {
    const entries = await LuckyDrawEntry.find({ drawId, customerPhone, ...DRAWABLE_ENTRY_FILTER }).sort({ entryNumber: -1 }).select('entryCode entryNumber').lean();
    return entries.map((e) => e.entryCode || `#${e.entryNumber}`);
  } catch (error) {
    console.error('[LuckyDraw] ticket list failed', error.message);
    return [];
  }
}

/** Sends a claimed email and records the outcome. From the 2nd verified entry on it lists all their tickets. */
async function deliver({ entryId, to, verified, drawId, customerPhone, data }) {
  const tickets = verified ? await ticketsInDraw({ drawId, customerPhone }) : [];
  const list = tickets.length > 1 ? { ticketCount: tickets.length, tickets: tickets.slice(0, MAX_LISTED_TICKETS) } : {};
  const sent = (await sendEmail(to, 'luckyDrawEntry', { ...data, ...list, ticketUrl: ticketUrl({ campaignId: data.campaignId, entryId }) })).success === true;
  if (entryId) await LuckyDrawEntry.updateOne({ _id: entryId }, { $set: { 'ticketEmail.status': sent ? 'sent' : 'failed' } });
  return sent;
}

/**
 * Emails a new entry's ticket, once per entry. Returns true when it was sent; false when it failed,
 * was already sent, or is still going after MAX_WAIT_MS.
 */
export async function sendTicketEmail({ entryId = null, to, verified = false, drawId, customerPhone, data, maxWaitMs = MAX_WAIT_MS }) {
  if (entryId) {
    const claimed = await LuckyDrawEntry.updateOne({ _id: entryId, ticketEmail: null }, { $set: { ticketEmail: { status: 'sending', tries: 1, at: new Date() } } });
    if (!claimed.modifiedCount) return false;
  }
  const delivery = deliver({ entryId, to, verified, drawId, customerPhone, data }).catch((error) => {
    console.error('[LuckyDraw] ticket email failed', error.message);
    return false;
  });
  let timer;
  const tooLong = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), maxWaitMs);
  });
  try {
    return await Promise.race([delivery, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tries failed ticket emails again (cron): 10 minutes apart, 3 tries in all, never once the draw has started. */
export async function retryTicketEmails({ now = new Date(), limit = 100 } = {}) {
  const due = {
    'ticketEmail.status': { $in: ['failed', 'sending'] },
    'ticketEmail.tries': { $lt: MAX_TICKET_EMAIL_TRIES },
    'ticketEmail.at': { $lte: new Date(now.getTime() - RETRY_AFTER_MS) },
  };
  const drawIds = await LuckyDrawEntry.distinct('drawId', due);
  if (!drawIds.length) return { sent: 0 };

  const open = await LuckyDraw.find({ _id: { $in: drawIds }, status: 'scheduled', 'picking.startedAt': null, 'reveal.startedAt': null }).select('campaignId drawDate').lean();
  const campaigns = await LuckyDrawCampaign.find({ _id: { $in: open.map((d) => d.campaignId) }, status: { $nin: ['draft', 'cancelled', 'suspended'] } })
    .select('name assignedStores.storeId assignedStores.storeName assignedStores.city prizeTiers.quantity')
    .lean();
  const campaignById = new Map(campaigns.map((c) => [String(c._id), c]));
  const drawById = new Map(open.filter((d) => campaignById.has(String(d.campaignId))).map((d) => [String(d._id), d]));

  const entries = await LuckyDrawEntry.find({ $and: [due, DRAWABLE_ENTRY_FILTER], drawId: { $in: [...drawById.values()].map((d) => d._id) }, customerEmail: { $nin: [null, ''] } })
    .sort({ 'ticketEmail.at': 1 })
    .limit(limit)
    .lean();

  async function retry(entry) {
    // Matching the last try makes two cron runs at once take it only once.
    const claimed = await LuckyDrawEntry.updateOne(
      { _id: entry._id, 'ticketEmail.status': entry.ticketEmail.status, 'ticketEmail.at': entry.ticketEmail.at },
      { $set: { 'ticketEmail.status': 'sending', 'ticketEmail.at': now }, $inc: { 'ticketEmail.tries': 1 } },
    );
    if (!claimed.modifiedCount) return false;
    const draw = drawById.get(String(entry.drawId));
    const campaign = campaignById.get(String(draw.campaignId));
    const store = campaign.assignedStores.find((s) => String(s.storeId) === String(entry.storeId));
    return deliver({
      entryId: entry._id,
      to: entry.customerEmail,
      verified: entry.mobileVerified,
      drawId: entry.drawId,
      customerPhone: entry.customerPhone,
      data: {
        campaignId: campaign._id,
        campaignName: campaign.name,
        entryNumber: entry.entryNumber,
        entryCode: entry.entryCode,
        customerName: entry.customerName,
        storeName: store?.storeName || null,
        storeCity: store?.city || null,
        drawDate: draw.drawDate,
        registeredAt: entry.createdAt,
        billAmount: entry.billAmount ?? null,
        totalPrizes: campaign.prizeTiers.reduce((sum, p) => sum + (p.quantity || 1), 0),
      },
    });
  }

  let sent = 0;
  for (let i = 0; i < entries.length; i += RETRY_BATCH) {
    const results = await Promise.allSettled(entries.slice(i, i + RETRY_BATCH).map(retry));
    for (const r of results) {
      if (r.status === 'rejected') console.error('[LuckyDraw] ticket email retry failed', r.reason?.message);
      else if (r.value) sent += 1;
    }
  }
  return { sent };
}
