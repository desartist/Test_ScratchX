/**
 * The Lucky Draw add-on in the demo (only while LUCKY_DRAW_ADDON_ENABLED is on): the offer is open, so the
 * banner and the whole activation (with the demo code) can be shown. In the full data the Retailer activated
 * it before the Diwali draw, and that draw's entries are counted.
 *
 * Plain relative imports (no "@/"), like the rest of the demo data.
 */
import AccountCode from '../../models/accountCodeModel.js';
import LuckyDraw from '../../models/luckyDrawModel.js';
import LuckyDrawActivation from '../../models/luckyDrawActivationModel.js';
import LuckyDrawCampaign from '../../models/luckyDrawCampaignModel.js';
import LuckyDrawCreditLot from '../../models/luckyDrawCreditLotModel.js';
import LuckyDrawEntry from '../../models/luckyDrawEntryModel.js';
import LuckyDrawLedger from '../../models/luckyDrawLedgerModel.js';
import LuckyDrawOffer from '../../models/luckyDrawOfferModel.js';
import LuckyDrawQrCode from '../../models/luckyDrawQrCodeModel.js';
import LuckyDrawWinner from '../../models/luckyDrawWinnerModel.js';

const DAY = 24 * 60 * 60 * 1000;
const IST = 330 * 60 * 1000;
/** 00:00 in India, `days` from today. */
const midnight = (days, now) => new Date(Math.floor((now.getTime() + IST) / DAY) * DAY - IST + days * DAY);

/** Opened before the demo's Smart plans (40 days ago), so both personas are on the add-on. */
export const createDemoAddonOffer = (now) =>
  LuckyDrawOffer.create({ version: 1, opensAt: midnight(-60, now), closesAt: midnight(45, now), freeEntries: 100, freeDays: 30, termsVersion: 'demo' });

/** Activates the add-on for a demo merchant 12 days ago and counts the entries of `campaignId`. */
export async function activateDemoAddon({ merchant, offer, campaignId = null, now }) {
  const activatedAt = new Date(midnight(-12, now).getTime() + 11 * 60 * 60 * 1000);
  const merchantId = merchant._id;
  const entries = campaignId ? await LuckyDrawEntry.find({ campaignId }).select('createdAt').sort({ createdAt: 1 }).lean() : [];
  const activation = await LuckyDrawActivation.create({ merchantId, offerId: offer._id, offerVersion: offer.version, termsVersion: offer.termsVersion, activatedAt, activatedBy: merchantId });
  const lot = await LuckyDrawCreditLot.create({
    merchantId, kind: 'free', quantity: offer.freeEntries, remaining: offer.freeEntries - entries.length,
    expiresAt: midnight(-12 + offer.freeDays, now), source: `activation:${activation._id}`,
  });
  await LuckyDrawLedger.insertMany([
    { merchantId, lotId: lot._id, type: 'granted', delta: offer.freeEntries, at: activatedAt },
    ...entries.map((e) => ({ merchantId, lotId: lot._id, type: 'used', delta: -1, entryId: e._id, at: e.createdAt })),
  ]);
  if (campaignId) await LuckyDrawEntry.updateMany({ campaignId }, { $set: { creditLotId: lot._id } });
  return { used: entries.length, left: lot.remaining };
}

// A demo that is still going on (another person, or the presenter's phone) keeps its activation.
const DEMO_LENGTH_MS = 30 * 60 * 1000;

/**
 * Everyone shares the demo accounts, and a business activates only once: after the first demo the
 * "Lucky Draw is here!" card would be gone until the next reset. So signing in takes back an activation from
 * an earlier demo. With `withDraws` the draws made in it go too (the Wholesaler); without, an account that
 * has draws is left alone, as they may have been prepared for a demo (the Retailer). Returns whether it did.
 */
export async function offerActivationAgain(merchantId, { withDraws = false, now = new Date() } = {}) {
  const old = await LuckyDrawActivation.findOne({ merchantId, activatedAt: { $lt: new Date(now.getTime() - DEMO_LENGTH_MS) } }).select('_id').lean();
  if (!old) return false;
  const drawIds = await LuckyDrawCampaign.distinct('_id', { merchantId });
  if (drawIds.length && !withDraws) return false;
  const campaignId = { $in: drawIds };
  await Promise.all([
    ...[LuckyDrawWinner, LuckyDrawEntry, LuckyDraw, LuckyDrawQrCode].map((Model) => Model.deleteMany({ campaignId })),
    LuckyDrawLedger.deleteMany({ merchantId }),
    LuckyDrawCreditLot.deleteMany({ merchantId }),
    AccountCode.deleteMany({ accountId: merchantId }),
  ]);
  await LuckyDrawCampaign.deleteMany({ merchantId });
  await LuckyDrawActivation.deleteOne({ _id: old._id });
  return true;
}
