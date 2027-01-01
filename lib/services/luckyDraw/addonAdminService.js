import Account from '@/models/accountModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawAddonEvent from '@/models/luckyDrawAddonEventModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import { ConflictError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { istDay } from '@/lib/luckyDraw/display';
import { logAction } from '@/lib/services/auditLogService';
import { merchantNames, merchantsMatching } from './adminService';
import { entryHistory } from './addonService';
import { balanceOf, offerFacts } from './entryCredits';

/** The Lucky Draw add-on for the ScratchX team: the offer, who activated it, and their entries. */
const PAGE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Totals over every lot: { free: { given, used, left, expired }, paidLeft }. */
async function lotTotals(now) {
  const usable = { $cond: [{ $gt: ['$expiresAt', now] }, '$remaining', 0] };
  const rows = await LuckyDrawCreditLot.aggregate([
    { $group: { _id: '$kind', given: { $sum: '$quantity' }, remaining: { $sum: '$remaining' }, left: { $sum: usable } } },
  ]);
  const free = rows.find((r) => r._id === 'free') || { given: 0, remaining: 0, left: 0 };
  return {
    free: { given: free.given, used: free.given - free.remaining, left: free.left, expired: free.remaining - free.left },
    paidLeft: rows.find((r) => r._id === 'paid')?.left || 0,
  };
}

/** The page: the offer and its versions, the numbers, and one page of who activated (newest first). */
export async function addonOverview({ q = '', page = 1, now = new Date() } = {}) {
  const term = String(q).trim();
  const filter = term ? { merchantId: { $in: await merchantsMatching(term) } } : {};
  const current = Math.max(1, Math.floor(Number(page) || 1));
  const [versions, activatedIds, viewed, started, totals, activations, total] = await Promise.all([
    LuckyDrawOffer.find().sort({ version: -1 }).limit(20).lean(),
    LuckyDrawActivation.distinct('merchantId'),
    LuckyDrawAddonEvent.countDocuments({ type: 'offer_viewed' }),
    LuckyDrawAddonEvent.countDocuments({ type: 'activation_started' }),
    lotTotals(now),
    LuckyDrawActivation.find(filter).sort({ activatedAt: -1, _id: -1 }).skip((current - 1) * PAGE).limit(PAGE).lean(),
    LuckyDrawActivation.countDocuments(filter),
  ]);
  const ids = activations.map((a) => a.merchantId);
  const [lots, names, editors, live] = await Promise.all([
    LuckyDrawCreditLot.find({ merchantId: { $in: ids } }).lean(),
    merchantNames(ids),
    Account.find({ _id: { $in: versions.map((v) => v.savedBy).filter(Boolean) } }).select('name email').lean(),
    LuckyDrawCampaign.distinct('merchantId', { merchantId: { $in: activatedIds }, status: { $ne: 'draft' } }),
  ]);
  const editorName = new Map(editors.map((a) => [String(a._id), a.name || a.email]));
  return {
    offer: versions[0] ? offerFacts(versions[0]) : null,
    versions: versions.map((v) => ({ ...offerFacts(v), firstDay: istDay(v.opensAt), savedAt: v.createdAt, savedBy: v.savedBy ? editorName.get(String(v.savedBy)) || 'ScratchX' : null })),
    stats: { viewed, started, activated: activatedIds.length, live: live.length, ...totals },
    activations: activations.map((a) => ({
      merchantId: String(a.merchantId),
      name: names.get(String(a.merchantId)) || 'Retailer',
      activatedAt: a.activatedAt,
      termsVersion: a.termsVersion,
      ...balanceOf(lots.filter((l) => String(l.merchantId) === String(a.merchantId)), now),
    })),
    total,
    page: current,
    pages: Math.max(1, Math.ceil(total / PAGE)),
  };
}

const dayStart = (value, message) => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? new Date(`${value}T00:00:00+05:30`) : null;
  // "2027-02-31" would quietly become 3 March.
  if (!at || Number.isNaN(at.getTime()) || istDay(at) !== value) throw new ValidationError(message);
  return at;
};
const whole = (value, max, message) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ValidationError(message);
  return n;
};

/**
 * Saves a new version of the offer; the newest is the current one and the old ones are the history.
 * What retailers already activated never changes. The price is not set here: it is carried over.
 * `version` is the one the editor was looking at, so two people can't undo each other's change.
 */
export async function saveOffer({ account, input }) {
  const firstDay = dayStart(input.firstDay, 'Choose the first day of the offer');
  const lastDay = dayStart(input.lastDay, 'Choose the last day of the offer');
  if (lastDay < firstDay) throw new ValidationError('The last day must be on or after the first day');
  const next = {
    opensAt: firstDay,
    closesAt: new Date(lastDay.getTime() + DAY_MS),
    freeEntries: whole(input.freeEntries, 100000, 'Free entries must be a whole number from 1 to 100000'),
    freeDays: whole(input.freeDays, 365, 'Free days must be a whole number from 1 to 365'),
    termsVersion: String(input.termsVersion || '').trim(),
  };
  if (!next.termsVersion || next.termsVersion.length > 40) throw new ValidationError('Enter the version of the approved terms');

  const last = await LuckyDrawOffer.findOne().sort({ version: -1 }).lean();
  const changed = () => new ConflictError('Someone else just changed the offer. Reload the page and try again.');
  if ((last?.version || 0) !== Number(input.version || 0)) throw changed();
  try {
    const saved = await LuckyDrawOffer.create({ ...next, version: (last?.version || 0) + 1, ...(last?.pricing ? { pricing: last.pricing } : {}), savedBy: account._id });
    await logAction(account._id, 'LUCKY_DRAW_OFFER_UPDATE', { metadata: { from: last ? offerFacts(last) : null, to: offerFacts(saved) } }).catch((e) => console.error('[LuckyDraw] offer change not logged', e.message));
    return offerFacts(saved);
  } catch (error) {
    if (error?.code === 11000) throw changed();
    throw error;
  }
}

/** One retailer's entry history, as they see it themselves. */
export function activationHistory(merchantId, { after = null } = {}) {
  requireObjectId(merchantId, 'Retailer not found');
  return entryHistory(merchantId, { after });
}
