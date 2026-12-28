import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';

/**
 * One email per customer for a whole draw (the reminder, the results), however many entries they
 * have. `field` on the entry ('drawReminder' | 'resultEmail') keeps { key, tries, nextTryAt, sentAt }
 * on all of the customer's entries; `key` says what it was for, so a new key is a new email.
 * A failed email is tried again on later runs, 15 minutes apart, 3 times in all.
 */
const MAX_TRIES = 3;
const RETRY_MS = 15 * 60 * 1000;
const BATCH = 10;

const unsent = (field, key, now) => ({
  $or: [
    { [`${field}.key`]: { $ne: key } },
    { [`${field}.key`]: key, [`${field}.sentAt`]: null, [`${field}.tries`]: { $lt: MAX_TRIES }, [`${field}.nextTryAt`]: { $lte: now } },
  ],
});

async function sendToCustomer({ field, key, drawId, lead, now, send }) {
  const tries = lead[field]?.key === key ? lead[field].tries + 1 : 1;
  const claim = { key, tries, nextTryAt: new Date(now.getTime() + RETRY_MS), sentAt: null };
  // Taken atomically, so two cron runs at once never send it twice.
  const taken = await LuckyDrawEntry.updateOne({ _id: lead._id, ...unsent(field, key, now) }, { $set: { [field]: claim } });
  if (!taken.modifiedCount) return false;
  const mine = { drawId, customerPhone: lead.customerPhone };
  await LuckyDrawEntry.updateMany(mine, { $set: { [field]: claim } });
  const result = await send(lead);
  if (!result?.success) return false;
  await LuckyDrawEntry.updateMany(mine, { $set: { [`${field}.sentAt`]: now } });
  return true;
}

/**
 * Emails the draw's customers who gave an email and match `match`, at most `limit` of them.
 * `send(lead)` gets the customer's newest entry that has an email and answers { success }.
 * Returns { sent, tried }.
 */
export async function emailOncePerCustomer({ field, key, drawId, match = {}, limit, now, send }) {
  const leads = await LuckyDrawEntry.aggregate([
    { $match: { $and: [{ drawId, customerEmail: { $nin: [null, ''] }, ...DRAWABLE_ENTRY_FILTER }, match, unsent(field, key, now)] } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$customerPhone', lead: { $first: '$$ROOT' } } },
    { $sort: { 'lead.createdAt': 1 } },
    { $limit: limit },
  ]);
  let sent = 0;
  for (let i = 0; i < leads.length; i += BATCH) {
    const results = await Promise.allSettled(leads.slice(i, i + BATCH).map(({ lead }) => sendToCustomer({ field, key, drawId, lead, now, send })));
    for (const r of results) {
      if (r.status === 'rejected') console.error(`[LuckyDraw] ${field} email failed`, r.reason?.message);
      else if (r.value) sent += 1;
    }
  }
  return { sent, tried: leads.length };
}
