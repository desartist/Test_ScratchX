import Account from '@/models/accountModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawAddonAlert from '@/models/luckyDrawAddonAlertModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import Notification from '@/models/notificationModel';
import Subscription from '@/models/subscriptionModel';
import '@/models/subscriptionPlanModel';
import { LUCKY_DRAW_ADDON_ENABLED } from '@/lib/featureFlags';
import { ADDON_ALERTS } from '@/lib/luckyDraw/addonAlerts';
import { lastDayBefore } from '@/lib/luckyDraw/addonDates';
import { balanceOf, currentOffer, offerFacts, unlimitedUntil } from './entryCredits';
import { sendEmail } from './notifier';

/**
 * Alerts to retailers about the Lucky Draw add-on, in the app and by email (section 10 of the brief).
 * Run last by the 5-minute Lucky Draw job. Each run works out from the data who should be told what;
 * LuckyDrawAddonAlert makes sure each thing is told once. Nothing here can stop an entry or a winner.
 *
 *   offer_open, offer_ending   retailers who can activate and have not; the last 7 days only the second
 *   activated, no_draw         after activating; 3 days later without a draw
 *   used_80 / 90 / 100         the highest one passed
 *   free_ending, free_expired  7 days before, and after; only while some are left
 *   unlimited_ending           older Smart retailers with Lucky Draws, 14 days before their year ends
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const USED_LEVELS = [100, 90, 80];
const UNLIMITED_NOTICE_DAYS = 14;
const LIMIT = 100;
const BATCH = 10;
const MAX_TRIES = 3;
const RETRY_MS = 15 * 60 * 1000;

// Only what just happened is told at any hour; the rest waits for the day in India.
const AT_ONCE = /^(activated|used_)/;
const istHour = (now) => new Date(now.getTime() + 330 * 60 * 1000).getUTCHours();
const isDaytime = (now) => istHour(now) >= 10 && istHour(now) < 20;

const group = (rows, key) => {
  const map = new Map();
  for (const row of rows) map.set(String(row[key]), [...(map.get(String(row[key])) || []), row]);
  return map;
};
const plans = (match = {}) =>
  Subscription.find({ ownerType: 'merchant', status: { $in: ['trial', 'active'] }, ...match }).populate('planId', 'features.canUseLuckyDraw').lean();

/** What an activated retailer should be told now, most useful first. `told`: the keys sent before. */
export function dueForActivated({ activation, balance, hasDraw, told, now }) {
  const { free, paidLeft } = balance;
  if (!free) return [];
  const due = [];
  const add = (key, kind) => !told.has(key) && due.push({ key, kind, data: { free, paidLeft } });
  const ends = new Date(free.expiresAt).getTime() - now.getTime();

  add('activated', 'activated');
  const level = USED_LEVELS.find((l) => (free.used / free.granted) * 100 >= l);
  // A level passed after a higher one was told says nothing new; 80 and 90 say nothing once they ended.
  if (level && (level === 100 || !free.expired) && !USED_LEVELS.some((l) => l >= level && told.has(`used_${l}`))) add(`used_${level}`, 'used');
  if (free.left > 0 && ends <= 7 * DAY_MS) add('free_ending', 'free_ending');
  if (free.expired && free.used < free.granted) add('free_expired', 'free_expired');
  if (!hasDraw && free.left > 0 && now.getTime() - new Date(activation.activatedAt).getTime() >= 3 * DAY_MS) add('no_draw', 'no_draw');
  return due;
}

async function activatedAlerts(now) {
  const activations = await LuckyDrawActivation.find().select('merchantId activatedAt').lean();
  if (!activations.length) return [];
  const ids = activations.map((a) => a.merchantId);
  const [lots, alerts, withDraw] = await Promise.all([
    LuckyDrawCreditLot.find({ merchantId: { $in: ids } }).lean().then((rows) => group(rows, 'merchantId')),
    LuckyDrawAddonAlert.find({ merchantId: { $in: ids } }).select('merchantId key').lean().then((rows) => group(rows, 'merchantId')),
    LuckyDrawCampaign.distinct('merchantId', { merchantId: { $in: ids }, status: { $ne: 'draft' } }),
  ]);
  const hasDraw = new Set(withDraw.map(String));
  return activations.flatMap((activation) => {
    const id = String(activation.merchantId);
    const told = new Set((alerts.get(id) || []).map((a) => a.key));
    return dueForActivated({ activation, balance: balanceOf(lots.get(id) || [], now), hasDraw: hasDraw.has(id), told, now }).map((d) => ({ ...d, merchantId: activation.merchantId }));
  });
}

async function offerAlerts(offer, now) {
  const closes = new Date(offer.closesAt).getTime();
  if (now < new Date(offer.opensAt) || now.getTime() >= closes) return [];
  const facts = offerFacts(offer);
  // The closing day is in the key: an offer that is extended is announced once more before its new end.
  const alert = closes - now.getTime() <= 7 * DAY_MS ? { key: `offer_ending:${facts.lastDay}`, kind: 'offer_ending' } : { key: 'offer_open', kind: 'offer_open' };
  const [activated, told] = await Promise.all([LuckyDrawActivation.distinct('merchantId'), LuckyDrawAddonAlert.distinct('merchantId', { key: alert.key })]);
  const byMerchant = group(await plans({ ownerId: { $nin: [...activated, ...told] } }), 'ownerId');
  return [...byMerchant.values()].filter((subs) => !unlimitedUntil(subs, offer, now)).map((subs) => ({ ...alert, merchantId: subs[0].ownerId, data: { offer: facts } }));
}

async function unlimitedAlerts(offer, now) {
  const soon = new Date(now.getTime() + UNLIMITED_NOTICE_DAYS * DAY_MS);
  // Only retailers who really run Lucky Draws.
  const merchants = await LuckyDrawCampaign.distinct('merchantId', { status: { $nin: ['draft', 'cancelled'] } });
  const byMerchant = group(await plans({ ownerId: { $in: merchants } }), 'ownerId');
  const ending = [...byMerchant.values()]
    .map((subs) => ({ merchantId: subs[0].ownerId, until: unlimitedUntil(subs, offer, now) }))
    .filter(({ until }) => until && until <= soon)
    .map((x) => ({ ...x, untilDay: lastDayBefore(x.until), key: `unlimited_ending:${lastDayBefore(x.until)}` }));
  if (!ending.length) return [];
  const ids = ending.map((e) => e.merchantId);
  const [alerts, draws] = await Promise.all([
    LuckyDrawAddonAlert.find({ merchantId: { $in: ids }, key: /^unlimited_ending:/ }).select('merchantId key').lean(),
    LuckyDrawCampaign.find({ merchantId: { $in: ids }, status: 'active' }).select('merchantId name endDate').sort({ endDate: -1 }).lean().then((rows) => group(rows, 'merchantId')),
  ]);
  const told = new Set(alerts.map((a) => `${a.merchantId}|${a.key}`));
  return ending
    .filter((e) => !told.has(`${e.merchantId}|${e.key}`))
    .map(({ merchantId, until, untilDay, key }) => {
      const draw = (draws.get(String(merchantId)) || []).find((d) => new Date(d.endDate) > until);
      return {
        key, kind: 'unlimited_ending', merchantId,
        data: { untilDay, offer: offerFacts(offer), canActivate: until >= new Date(offer.opensAt) && until < new Date(offer.closesAt), openDraw: draw ? { name: draw.name, lastDay: lastDayBefore(draw.endDate) } : null },
      };
    });
}

/**
 * Where this alert may be emailed, by what the retailer chose in Settings, or null (then only in the app).
 * The two announcements are marketing, which is off unless they turned it on; the rest is about their own account.
 */
function emailOf(account, key) {
  const wants = account.notificationPreferences || {};
  const allowed = key.startsWith('offer_') ? wants.marketing === true : wants.subscription !== false;
  return allowed && account.preferences?.emailNotifications !== false && account.email ? account.email : null;
}
const ACCOUNT_FIELDS = 'name email role status notificationPreferences preferences.emailNotifications';

/** Sends (or tries again) one alert's email and notes how it went. */
async function emailAlert(alert, account, now) {
  const tries = alert.tries + 1;
  // Taken first, so two jobs at once never send it twice.
  const taken = await LuckyDrawAddonAlert.updateOne(
    { _id: alert._id, email: 'waiting', tries: alert.tries },
    { $set: { tries, nextTryAt: new Date(now.getTime() + RETRY_MS) } },
  );
  if (!taken.modifiedCount) return;
  const result = await sendEmail(emailOf(account, alert.key), 'luckyDrawAddonAlert', { merchantName: account.name, title: alert.title, lines: alert.lines, path: alert.path, label: alert.label });
  const email = result?.success ? 'sent' : tries >= MAX_TRIES ? 'failed' : 'waiting';
  if (email !== 'waiting') await LuckyDrawAddonAlert.updateOne({ _id: alert._id }, { $set: { email } });
}

async function tell({ merchantId, key, kind, data }, account, now) {
  const content = ADDON_ALERTS[kind](data);
  let alert;
  try {
    alert = await LuckyDrawAddonAlert.create({ merchantId, key, ...content, email: emailOf(account, key) ? 'waiting' : 'none', nextTryAt: now });
  } catch (error) {
    if (error?.code === 11000) return false; // Another job just told them.
    throw error;
  }
  await Notification.create({
    ownerType: 'merchant', ownerId: merchantId, type: 'lucky_draw', title: content.title, message: content.lines.join(' '),
    severity: /^(used_100|free_expired|unlimited_ending)/.test(key) ? 'high' : 'info', actionUrl: content.path, actionText: content.label, groupKey: `lucky-draw-addon:${key}`,
  }).catch((error) => console.error('[LuckyDraw] add-on notification failed', key, error.message));
  if (alert.email === 'waiting') await emailAlert(alert, account, now);
  return true;
}

async function inBatches(items, work) {
  let done = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    for (const r of await Promise.allSettled(items.slice(i, i + BATCH).map(work))) {
      if (r.status === 'rejected') console.error('[LuckyDraw] add-on alert failed', r.reason?.message);
      else if (r.value) done += 1;
    }
  }
  return done;
}
const accountsOf = async (rows) => new Map((await Account.find({ _id: { $in: rows.map((r) => r.merchantId) } }).select(ACCOUNT_FIELDS).lean()).map((a) => [String(a._id), a]));

/** Tells retailers what they should know now, at most `limit` alerts a run. Never throws. Returns { sent }. */
export async function sendAddonAlerts({ now = new Date(), limit = LIMIT } = {}) {
  if (LUCKY_DRAW_ADDON_ENABLED !== true) return { sent: 0 };
  try {
    const offer = await currentOffer();
    if (!offer) return { sent: 0 };
    const daytime = isDaytime(now);
    const due = (await activatedAlerts(now)).filter((a) => daytime || AT_ONCE.test(a.key));
    // The announcement last: it can be for every retailer.
    if (daytime) due.push(...(await unlimitedAlerts(offer, now)), ...(await offerAlerts(offer, now)));

    const accounts = await accountsOf(due);
    const reachable = due.filter((a) => {
      const account = accounts.get(String(a.merchantId));
      return account?.role === 'Merchant' && account.status === 'active';
    });
    const sent = await inBatches(reachable.slice(0, limit), (a) => tell(a, accounts.get(String(a.merchantId)), now));

    const waiting = await LuckyDrawAddonAlert.find({ email: 'waiting', tries: { $lt: MAX_TRIES }, nextTryAt: { $lte: now } }).sort({ nextTryAt: 1 }).limit(limit).lean();
    const owners = await accountsOf(waiting);
    await inBatches(waiting, async (alert) => {
      const account = owners.get(String(alert.merchantId));
      if (account && emailOf(account, alert.key)) await emailAlert(alert, account, now);
      else await LuckyDrawAddonAlert.updateOne({ _id: alert._id }, { $set: { email: 'none' } });
    });
    return { sent };
  } catch (error) {
    console.error('[LuckyDraw] add-on alerts failed', error);
    return { sent: 0 };
  }
}
