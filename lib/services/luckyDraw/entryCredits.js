import mongoose from 'mongoose';
import Subscription from '@/models/subscriptionModel';
import '@/models/subscriptionPlanModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import { ConflictError } from '@/lib/errors';
import { LUCKY_DRAW_ADDON_ENABLED } from '@/lib/featureFlags';
import { lastDayBefore } from '@/lib/luckyDraw/addonDates';
import { runAllOrNothing } from '@/lib/services/allOrNothing';

/**
 * How many Lucky Draw entries a business can still take, and using them up one by one
 * (docs/lucky-draw-addon-prompt.md, sections 3 and 7).
 *
 * With the add-on switched off, or before an offer is set up, nothing is counted. Otherwise a retailer
 * whose Smart plan is from before the offer has no limit until that plan's year ends, and everyone
 * else uses the entries of their add-on: free ones first, then paid, the one that ends soonest first.
 */

// A plan's year, for subscriptions saved without an end date.
const PLAN_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export const currentOffer = () => LuckyDrawOffer.findOne().sort({ version: -1 }).lean();

export const activePlans = (merchantId) =>
  Subscription.find({ ownerType: 'merchant', ownerId: merchantId, status: { $in: ['trial', 'active'] } }).populate('planId', 'features.canUseLuckyDraw').lean();

const includesLuckyDraw = (sub) => (sub.planId ? sub.planId.features?.canUseLuckyDraw === true : sub.planType === 'SMART');

/**
 * Until when this retailer keeps Lucky Draw without an entry limit, or null. That is every retailer
 * whose plan with Lucky Draw (Smart) began before the offer opened. Plans themselves never end in this
 * app; what ends is their year, the "Valid until" on the dashboard, so that is the date used.
 */
export function unlimitedUntil(plans, offer, now) {
  let until = null;
  for (const sub of plans.filter(includesLuckyDraw)) {
    // A renewal or an upgrade starts a new year (grantedAt), so it counts from then.
    const began = new Date(sub.unlimitedScratches?.grantedAt || sub.purchaseDate || sub.createdAt);
    const ends = new Date(sub.unlimitedScratches?.validUntil || began.getTime() + PLAN_YEAR_MS);
    if (offer && began >= new Date(offer.opensAt)) continue;
    if (ends > now && (!until || ends > until)) until = ends;
  }
  return until;
}

/** What can still be used of a lot now. */
export const usableIn = (lot, now) => (new Date(lot.expiresAt) > now ? lot.remaining : 0);

/** The offer as the screens and alerts show it. */
export const offerFacts = (offer) => ({
  version: offer.version,
  opensAt: offer.opensAt,
  closesAt: offer.closesAt,
  lastDay: lastDayBefore(offer.closesAt),
  freeEntries: offer.freeEntries,
  freeDays: offer.freeDays,
  termsVersion: offer.termsVersion,
});

/** A business's lots added up: { free, paidLeft, paidBought }. */
export function balanceOf(lots, now) {
  const free = lots.find((lot) => lot.kind === 'free') || null;
  const paid = lots.filter((lot) => lot.kind === 'paid');
  return {
    free: free && {
      granted: free.quantity,
      used: free.quantity - free.remaining,
      left: usableIn(free, now),
      expiresAt: free.expiresAt,
      lastDay: lastDayBefore(free.expiresAt),
      expired: new Date(free.expiresAt) <= now,
    },
    paidLeft: paid.reduce((sum, lot) => sum + usableIn(lot, now), 0),
    paidBought: paid.reduce((sum, lot) => sum + lot.quantity, 0),
  };
}

/**
 *   counted      false: no limit (then nothing else matters)
 *   left         entries that can be used now, free and paid
 *   activated    the add-on was activated, whether or not anything is left
 *   canActivate  not activated yet, and the free offer is open to them now
 */
export async function entryAllowance(merchantId, now = new Date()) {
  if (LUCKY_DRAW_ADDON_ENABLED !== true) return { counted: false };
  const [offer, plans, lots] = await Promise.all([currentOffer(), activePlans(merchantId), LuckyDrawCreditLot.find({ merchantId }).lean()]);
  if (!offer || unlimitedUntil(plans, offer, now)) return { counted: false };
  const activated = lots.length > 0;
  return {
    counted: true,
    left: lots.reduce((sum, lot) => sum + usableIn(lot, now), 0),
    activated,
    canActivate: !activated && plans.length > 0 && now >= new Date(offer.opensAt) && now < new Date(offer.closesAt),
  };
}

const noEntries = (message, details) => Object.assign(new ConflictError(message), { code: 'NO_ENTRIES', ...(details ? { details } : {}) });
const forCustomer = () => noEntries("This Lucky Draw can't take more entries right now. Please ask the store.");

/** Before a customer's scan, code or details are taken: refuses with NO_ENTRIES when there is nothing left. */
export async function assertEntriesLeft(merchantId, now = new Date()) {
  const allowance = await entryAllowance(merchantId, now);
  if (allowance.counted && allowance.left < 1) throw forCustomer();
  return allowance;
}

/** The same for the store's QR screen, worded for the shop. The owner is also told what they can do. */
export async function assertEntriesLeftForScreen(merchantId, { isOwner, now = new Date() }) {
  const allowance = await entryAllowance(merchantId, now);
  if (!allowance.counted || allowance.left > 0) return;
  if (!isOwner) throw noEntries('Please ask the account owner to add entries.');
  if (allowance.canActivate) throw noEntries('Activate the Lucky Draw add-on to take entries.', { action: 'activate' });
  throw noEntries('Add entries to continue.', { action: 'add' });
}

/** Takes one entry from the right lot, or refuses. One update that can't take a lot below zero. */
async function takeOne({ merchantId, now, session }) {
  const usable = { merchantId, remaining: { $gt: 0 }, expiresAt: { $gt: now } };
  for (;;) {
    // "free" sorts before "paid".
    const lot = await LuckyDrawCreditLot.findOneAndUpdate(usable, { $inc: { remaining: -1 } }, { sort: { kind: 1, expiresAt: 1, _id: 1 }, new: true, session }).lean();
    if (lot) return lot;
    // Another customer may have taken that lot's last one while a later lot still has some.
    if (!(await LuckyDrawCreditLot.exists(usable).session(session))) throw forCustomer();
  }
}

/**
 * Saves an entry together with the one it uses up: both, with a line in the ledger, or neither.
 * `save({ _id, creditLotId, session })` creates the entry; `remove(_id)` undoes that where the database
 * has no transactions.
 */
export function saveWithCredit({ merchantId, now, save, remove }) {
  return runAllOrNothing(async ({ session, onRollback }) => {
    const _id = new mongoose.Types.ObjectId();
    const lot = await takeOne({ merchantId, now, session });
    onRollback(() => LuckyDrawCreditLot.updateOne({ _id: lot._id }, { $inc: { remaining: 1 } }));
    const entry = await save({ _id, creditLotId: lot._id, session });
    onRollback(() => remove(_id));
    await LuckyDrawLedger.create([{ merchantId, lotId: lot._id, type: 'used', delta: -1, entryId: _id, at: now }], { session });
    return entry;
  });
}
