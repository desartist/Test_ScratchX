import Account from '@/models/accountModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawAddonEvent from '@/models/luckyDrawAddonEventModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import { ConflictError, ValidationError } from '@/lib/errors';
import { maskedAccountPhone, tenDigitPhone } from '@/lib/accountPhone';
import { freeEntriesExpiry, lastDayBefore } from '@/lib/luckyDraw/addonDates';
import { checkAccountCode, sendAccountCode, spendAccountCode } from '@/lib/services/accountCodeService';
import { runAllOrNothing } from '@/lib/services/allOrNothing';
import { activePlans, balanceOf, currentOffer, offerFacts, unlimitedUntil } from './entryCredits';

/**
 * The Lucky Draw add-on (docs/lucky-draw-addon-prompt.md): a business activates it with a code sent to
 * its registered mobile, and gets free entries once. Everything about the offer is in LuckyDrawOffer.
 */
const PURPOSE = 'lucky_draw_activation';

const refuse = (code, message) => Object.assign(new ConflictError(message), { code });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The approved price, or null while any part of it is missing: then nothing can be bought. */
function approvedPricing(offer) {
  const p = offer?.pricing;
  if (!p?.ratePaise || p.taxPercent == null || !p.quantities?.length || !p.paidDays) return null;
  return { ratePaise: p.ratePaise, taxPercent: p.taxPercent, quantities: p.quantities, paidDays: p.paidDays };
}

/**
 * Where a business stands with the add-on, for the dashboard and the add-on's pages.
 *
 *   state  unlimited      a Smart plan from before the offer: no entry limit until `until`
 *          active         activated, with entries left
 *          no_credits     activated, nothing left to use
 *          eligible       can activate now
 *          not_open       the offer has not opened yet
 *          offer_closed   never activated, and the offer is over
 *          no_plan        needs an active plan first
 *          unavailable    no offer has been set up
 */
export async function addonStatus(merchantId, now = new Date()) {
  const [offer, activation, plans, account] = await Promise.all([
    currentOffer(),
    LuckyDrawActivation.findOne({ merchantId }).lean(),
    activePlans(merchantId),
    Account.findById(merchantId).select('phone name businessInfo.businessName').lean(),
  ]);
  const base = {
    offer: offer && offerFacts(offer),
    pricing: approvedPricing(offer),
    phone: maskedAccountPhone(account?.phone),
    businessName: account?.businessInfo?.businessName || account?.name || null,
  };

  const until = unlimitedUntil(plans, offer, now);
  if (until) return { ...base, state: 'unlimited', until, untilDay: lastDayBefore(until) };
  if (activation) {
    const balance = balanceOf(await LuckyDrawCreditLot.find({ merchantId }).lean(), now);
    const left = (balance.free?.left || 0) + balance.paidLeft;
    return { ...base, state: left > 0 ? 'active' : 'no_credits', activatedAt: activation.activatedAt, ...balance };
  }
  if (!offer) return { ...base, state: 'unavailable' };
  if (now >= new Date(offer.closesAt)) return { ...base, state: 'offer_closed' };
  if (!plans.length) return { ...base, state: 'no_plan' };
  if (now < new Date(offer.opensAt)) return { ...base, state: 'not_open' };
  return { ...base, state: 'eligible' };
}

const REFUSALS = {
  unlimited: ['NOT_NEEDED', 'Your plan already includes Lucky Draw without an entry limit.'],
  not_open: ['OFFER_NOT_OPEN', 'This offer has not started yet.'],
  offer_closed: ['OFFER_CLOSED', 'This free offer has ended.'],
  no_plan: ['NO_PLAN', 'You need an active ScratchX plan to activate Lucky Draw.'],
  unavailable: ['OFFER_NOT_OPEN', 'Lucky Draw can’t be activated right now.'],
};

const isActivated = (status) => ['active', 'no_credits'].includes(status.state);

/** The account's own mobile. Never one the browser sent. */
async function registeredPhone(merchantId) {
  const account = await Account.findById(merchantId).select('phone').lean();
  const phone = tenDigitPhone(account?.phone);
  if (!phone) throw refuse('NO_PHONE', 'Add your mobile number in Settings first.');
  return phone;
}

/** Notes the first time a business looked at the offer or asked for a code. Only a number for the admin: never fails. */
export async function noteAddonEvent(merchantId, type, now = new Date()) {
  try {
    await LuckyDrawAddonEvent.updateOne({ merchantId, type }, { $setOnInsert: { at: now } }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) console.error('[LuckyDraw] add-on event not saved', type, error.message);
  }
}

/** Sends the activation code to the registered mobile. Answers { activated: true } when there is nothing to do. */
export async function requestActivationCode({ merchantId, sessionId, now = new Date() }) {
  const status = await addonStatus(merchantId, now);
  if (isActivated(status)) return { activated: true };
  if (status.state !== 'eligible') throw refuse(...REFUSALS[status.state]);
  const phone = await registeredPhone(merchantId);
  const sent = await sendAccountCode({ accountId: merchantId, phone, purpose: PURPOSE, reference: status.offer.version, sessionId, now });
  await noteAddonEvent(merchantId, 'activation_started', now);
  return { activated: false, sentTo: maskedAccountPhone(phone), ...sent };
}

/** Saves the activation, the free entries, their ledger line and "this number is verified": all or nothing. */
function grant({ merchantId, accountId, offer, now }) {
  return runAllOrNothing(async ({ session, onRollback }) => {
    const [activation] = await LuckyDrawActivation.create(
      [{ merchantId, offerId: offer._id, offerVersion: offer.version, termsVersion: offer.termsVersion, activatedAt: now, activatedBy: accountId }],
      { session },
    );
    onRollback(() => LuckyDrawActivation.deleteOne({ _id: activation._id }));
    const [lot] = await LuckyDrawCreditLot.create(
      [{ merchantId, kind: 'free', quantity: offer.freeEntries, remaining: offer.freeEntries, expiresAt: freeEntriesExpiry(now, offer.freeDays), source: `activation:${activation._id}` }],
      { session },
    );
    onRollback(() => LuckyDrawCreditLot.deleteOne({ _id: lot._id }));
    const [line] = await LuckyDrawLedger.create([{ merchantId, lotId: lot._id, type: 'granted', delta: offer.freeEntries, at: now }], { session });
    onRollback(() => LuckyDrawLedger.deleteOne({ _id: line._id }));
    await Account.updateOne({ _id: merchantId }, { $set: { isPhoneVerified: true, phoneVerifiedAt: now } }, { session });
  });
}

/**
 * Checks the code and activates the add-on. The offer must be open now, not only when the code was
 * sent. Trying again after it worked answers the same activation, also once the offer has closed, and
 * never gives free entries twice (LuckyDrawActivation is unique per business).
 */
export async function activateAddon({ merchantId, accountId = merchantId, sessionId, code, acceptTerms, now = new Date() }) {
  const status = await addonStatus(merchantId, now);
  if (isActivated(status)) return status;
  if (status.state !== 'eligible') throw refuse(...REFUSALS[status.state]);
  if (acceptTerms !== true) throw Object.assign(new ValidationError('Please accept the Lucky Draw add-on terms.'), { code: 'TERMS_REQUIRED' });

  const phone = await registeredPhone(merchantId);
  const checked = await checkAccountCode({ accountId: merchantId, phone, purpose: PURPOSE, reference: status.offer.version, sessionId, code, now });
  const offer = await currentOffer();
  try {
    await grant({ merchantId, accountId, offer, now });
    await spendAccountCode(checked, now);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    // Another press got there first. Where the database has no transactions, its free entries may be a moment behind.
    for (let i = 0; i < 20 && !(await LuckyDrawCreditLot.exists({ merchantId, kind: 'free' })); i += 1) await sleep(50);
  }
  return addonStatus(merchantId, now);
}

const HISTORY_PAGE = 20;
const CURSOR = /^(\d{1,15})_([a-f0-9]{24})$/;

/**
 * Every change to this business's entries, newest first: entries added, and each customer entry that
 * used one. `after` is the `next` of the page before; `next` is null on the last page.
 */
export async function entryHistory(merchantId, { after = null } = {}) {
  const query = { merchantId };
  if (after) {
    const cursor = CURSOR.exec(String(after));
    if (!cursor) throw new ValidationError('Unknown page');
    const at = new Date(Number(cursor[1]));
    query.$or = [{ at: { $lt: at } }, { at, _id: { $lt: cursor[2] } }];
  }
  const rows = await LuckyDrawLedger.find(query).sort({ at: -1, _id: -1 }).limit(HISTORY_PAGE + 1).lean();
  const lines = rows.slice(0, HISTORY_PAGE);
  const [lots, entries] = await Promise.all([
    LuckyDrawCreditLot.find({ _id: { $in: lines.map((l) => l.lotId) } }).select('kind').lean(),
    LuckyDrawEntry.find({ _id: { $in: lines.map((l) => l.entryId).filter(Boolean) } }).select('entryCode customerName campaignId storeId').lean(),
  ]);
  const draws = await LuckyDrawCampaign.find({ _id: { $in: entries.map((e) => e.campaignId) }, merchantId }).select('name assignedStores.storeId assignedStores.storeName').lean();
  const byId = (list) => new Map(list.map((x) => [String(x._id), x]));
  const [lotOf, entryOf, drawOf] = [lots, entries, draws].map(byId);

  const items = lines.map((line) => {
    const entry = line.entryId ? entryOf.get(String(line.entryId)) : null;
    const draw = entry ? drawOf.get(String(entry.campaignId)) : null;
    return {
      id: String(line._id),
      at: line.at,
      change: line.delta,
      kind: lotOf.get(String(line.lotId))?.kind || 'free',
      entry: entry && {
        code: entry.entryCode,
        customerName: entry.customerName,
        drawId: draw ? String(draw._id) : null,
        drawName: draw?.name || null,
        storeName: draw?.assignedStores?.find((s) => String(s.storeId) === String(entry.storeId))?.storeName || null,
      },
    };
  });
  const last = lines.at(-1);
  return { items, next: rows.length > HISTORY_PAGE ? `${new Date(last.at).getTime()}_${last._id}` : null };
}
