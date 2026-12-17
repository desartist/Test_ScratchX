/**
 * Shared retailer facts for the network screens and metrics, so every page and every
 * number uses the same definitions (docs/super-distributor.md, "Metric definitions").
 *
 *  - Current subscription: the retailer's newest subscription that isn't cancelled.
 *    (Each renewal creates a new Subscription and cancels the old one.)
 *  - Paying retailer (D2): current subscription status "active" (not "trial") and
 *    unlimitedScratches.validUntil in the future.
 *  - Activated (D4): has an Instant Win campaign that is active or ended, or a Lucky Draw
 *    past draft.
 */
import CustomerParticipation from '@/models/customerParticipationModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import Subscription from '@/models/subscriptionModel';
import Campaign from '@/models/campaignModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';

const key = (id) => String(id);

/** Map merchantId -> current subscription (lean), for the given retailers. */
export async function currentSubscriptions(merchantIds) {
  if (!merchantIds.length) return new Map();
  const subs = await Subscription.find({
    ownerType: 'merchant',
    ownerId: { $in: merchantIds },
    status: { $ne: 'cancelled' },
  })
    .select('ownerId planType status unlimitedScratches.validUntil purchaseDate createdAt')
    .sort({ createdAt: -1 })
    .lean();
  const out = new Map();
  for (const sub of subs) if (!out.has(key(sub.ownerId))) out.set(key(sub.ownerId), sub);
  return out;
}

export function isPaying(subscription, now = new Date()) {
  const validUntil = subscription?.unlimitedScratches?.validUntil;
  return subscription?.status === 'active' && !!validUntil && new Date(validUntil) > now;
}

/** Map merchantId -> { instantWinActive, instantWinLive, luckyDraws, activated } (counts only). */
export async function campaignActivity(merchantIds) {
  if (!merchantIds.length) return new Map();
  const [instant, lucky] = await Promise.all([
    Campaign.aggregate([
      { $match: { merchantId: { $in: merchantIds } } },
      {
        $group: {
          _id: '$merchantId',
          active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          live: { $sum: { $cond: [{ $in: ['$status', ['active', 'ended']] }, 1, 0] } },
        },
      },
    ]),
    LuckyDrawCampaign.aggregate([
      { $match: { merchantId: { $in: merchantIds }, status: { $ne: 'draft' } } },
      { $group: { _id: '$merchantId', n: { $sum: 1 } } },
    ]),
  ]);
  const out = new Map();
  const get = (id) => {
    if (!out.has(key(id))) out.set(key(id), { instantWinActive: 0, instantWinLive: 0, luckyDraws: 0, activated: false });
    return out.get(key(id));
  };
  for (const row of instant) Object.assign(get(row._id), { instantWinActive: row.active, instantWinLive: row.live });
  for (const row of lucky) get(row._id).luckyDraws = row.n;
  for (const value of out.values()) value.activated = value.instantWinLive > 0 || value.luckyDraws > 0;
  return out;
}

export const EMPTY_ACTIVITY = Object.freeze({ instantWinActive: 0, instantWinLive: 0, luckyDraws: 0, activated: false });

export function retailerName(merchant) {
  return merchant?.profile?.storeName || merchant?.businessInfo?.businessName || merchant?.name || merchant?.email || 'Retailer';
}

/** Map merchantId -> latest customer scan or Lucky Draw entry (Date), counts only — no shopper data. */
export async function lastCustomerActivity(merchantIds) {
  const out = new Map();
  if (!merchantIds.length) return out;
  const bump = (id, at) => {
    if (at && (!out.has(key(id)) || out.get(key(id)) < at)) out.set(key(id), at);
  };
  const [scans, drawCampaigns] = await Promise.all([
    CustomerParticipation.aggregate([{ $match: { merchant_id: { $in: merchantIds } } }, { $group: { _id: '$merchant_id', last: { $max: '$createdAt' } } }]),
    LuckyDrawCampaign.find({ merchantId: { $in: merchantIds } }).select('_id merchantId').lean(),
  ]);
  for (const row of scans) bump(row._id, row.last);
  if (drawCampaigns.length) {
    const merchantOf = new Map(drawCampaigns.map((c) => [key(c._id), c.merchantId]));
    const entries = await LuckyDrawEntry.aggregate([
      { $match: { campaignId: { $in: drawCampaigns.map((c) => c._id) } } },
      { $group: { _id: '$campaignId', last: { $max: '$createdAt' } } },
    ]);
    for (const row of entries) bump(merchantOf.get(key(row._id)), row.last);
  }
  return out;
}
