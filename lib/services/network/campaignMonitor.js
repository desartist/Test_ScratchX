/**
 * Network campaign monitor (docs/super-distributor.md, P1 step 5; spec KRA 08).
 * Read-only: Instant Win and Lucky Draw campaigns of the retailers in a scope, with counts
 * only. No shopper field (name, phone, bill, entry) is ever selected.
 *
 * Tabs (drafts are never shown):
 *   active    Instant Win live now; Lucky Draw published and started
 *   upcoming  launched or published but the start date is ahead
 *   paused    paused (a Lucky Draw suspended by ScratchX counts here too)
 *   completed Instant Win past its end date or ended; Lucky Draw ended or cancelled
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Campaign from '@/models/campaignModel';
import CustomerParticipation from '@/models/customerParticipationModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ValidationError } from '@/lib/errors';
import { campaignDisplayStatus } from '@/lib/campaignDisplayStatus';
import { assertInScope } from './scope';
import { retailerName } from './retailerStatus';

export const CAMPAIGN_TABS = ['active', 'upcoming', 'paused', 'completed'];
export const CAMPAIGN_KINDS = ['all', 'instant_win', 'lucky_draw'];
const DAY = 24 * 60 * 60 * 1000;
const ENDING_SOON_DAYS = 7;
const key = (id) => String(id);
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const label = (a) => a?.profile?.companyName || a?.name || a?.email || '—';

export function instantWinTab(campaign, now = new Date()) {
  const shown = campaignDisplayStatus(campaign, now);
  if (shown === 'draft') return null;
  if (shown === 'scheduled') return 'upcoming';
  if (shown === 'ended') return 'completed';
  return shown === 'paused' ? 'paused' : 'active';
}

export function luckyDrawTab(campaign, now = new Date()) {
  switch (campaign.status) {
    case 'active':
      return new Date(campaign.startDate) > now ? 'upcoming' : 'active';
    case 'paused':
    case 'suspended':
      return 'paused';
    case 'ended':
    case 'cancelled':
      return 'completed';
    default:
      return null; // draft
  }
}

async function countBy(Model, match, field, extra = {}) {
  if (!match[field]?.$in?.length) return new Map();
  const rows = await Model.aggregate([{ $match: match }, { $group: { _id: `$${field}`, n: { $sum: 1 }, ...extra } }]);
  return new Map(rows.map((r) => [key(r._id), r]));
}

/**
 * listNetworkCampaigns(scope, { tab, kind, distributorId, merchantId, q, page, limit })
 * → { counts: { active, upcoming, paused, completed }, kindCounts, endingSoon, total, page, limit, campaigns }
 */
export async function listNetworkCampaigns(scope, { tab = 'active', kind = 'all', distributorId, merchantId, q = '', page = 1, limit = 25, now = new Date() } = {}) {
  if (!CAMPAIGN_TABS.includes(tab)) throw new ValidationError(`tab must be one of ${CAMPAIGN_TABS.join(', ')}`);
  if (!CAMPAIGN_KINDS.includes(kind)) throw new ValidationError(`kind must be one of ${CAMPAIGN_KINDS.join(', ')}`);
  if (distributorId) await assertInScope(scope, 'distributor', distributorId);
  if (merchantId) await assertInScope(scope, 'merchant', merchantId);

  const retailerQuery = { $and: [scope.filters.merchants, ...(distributorId ? [{ parentId: oid(distributorId) }] : []), ...(merchantId ? [{ _id: oid(merchantId) }] : [])] };
  const retailers = await Account.find(retailerQuery).select('name parentId profile.storeName businessInfo.businessName businessInfo.city').lean();
  const retailerBy = new Map(retailers.map((r) => [key(r._id), r]));
  const ids = retailers.map((r) => r._id);
  const rx = q ? new RegExp(escapeRx(q), 'i') : null;
  const matchesQ = (name, r) => !rx || rx.test(name || '') || rx.test(retailerName(r) || '');

  const [instant, lucky] = await Promise.all([
    kind === 'lucky_draw' || !ids.length
      ? []
      : Campaign.find({ merchantId: { $in: ids }, isDeleted: { $ne: true }, status: { $ne: 'draft' } })
          .select('campaignName merchantId status startDate endDate allocated_scratch_cards used_scratch_cards redeemed_scratch_cards tracking.qrCodesScanned')
          .lean(),
    kind === 'instant_win' || !ids.length
      ? []
      : LuckyDrawCampaign.find({ merchantId: { $in: ids }, status: { $ne: 'draft' } })
          .select('name merchantId status drawType startDate endDate revealDate entryTarget')
          .lean(),
  ]);

  const rows = [
    ...instant.map((c) => ({ kind: 'instant_win', doc: c, name: c.campaignName, tab: instantWinTab(c, now), sortAt: c.endDate })),
    ...lucky.map((c) => ({ kind: 'lucky_draw', doc: c, name: c.name, tab: luckyDrawTab(c, now), sortAt: c.revealDate || c.endDate })),
  ].filter((r) => r.tab && matchesQ(r.name, retailerBy.get(key(r.doc.merchantId))));

  const counts = Object.fromEntries(CAMPAIGN_TABS.map((t) => [t, rows.filter((r) => r.tab === t).length]));
  const soon = new Date(now.getTime() + ENDING_SOON_DAYS * DAY);
  const isEndingSoon = (r) => r.tab === 'active' && new Date(r.doc.endDate) <= soon;
  const inTab = rows
    .filter((r) => r.tab === tab)
    // Active / upcoming: soonest first. Paused / completed: most recent first.
    .sort((a, b) => (['active', 'upcoming'].includes(tab) ? new Date(a.sortAt) - new Date(b.sortAt) : new Date(b.sortAt) - new Date(a.sortAt)));

  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const pageRows = inTab.slice((p - 1) * l, p * l);

  // Counts for this page only (no shopper data).
  const iwIds = pageRows.filter((r) => r.kind === 'instant_win').map((r) => r.doc._id);
  const ldIds = pageRows.filter((r) => r.kind === 'lucky_draw').map((r) => r.doc._id);
  const [scans, entries, winners, nextDraws, distributors] = await Promise.all([
    countBy(CustomerParticipation, { campaign_id: { $in: iwIds } }, 'campaign_id'),
    countBy(LuckyDrawEntry, { campaignId: { $in: ldIds } }, 'campaignId', {
      // Same rule as the draw (DRAWABLE_ENTRY_FILTER): everything not pending or disqualified.
      eligible: { $sum: { $cond: [{ $in: [{ $ifNull: ['$status', 'eligible'] }, ['pending_verification', 'disqualified']] }, 0, 1] } },
    }),
    countBy(LuckyDrawWinner, { campaignId: { $in: ldIds } }, 'campaignId', { redeemed: { $sum: { $cond: [{ $eq: ['$status', 'redeemed'] }, 1, 0] } } }),
    ldIds.length ? LuckyDraw.find({ campaignId: { $in: ldIds }, status: 'scheduled' }).select('campaignId drawDate').lean() : [],
    Account.find({ _id: { $in: [...new Set(pageRows.map((r) => key(retailerBy.get(key(r.doc.merchantId))?.parentId)).filter((x) => x && x !== 'undefined'))] } })
      .select('name email profile.companyName')
      .lean(),
  ]);
  const nextDrawBy = new Map(nextDraws.map((d) => [key(d.campaignId), d.drawDate]));
  const distributorBy = new Map(distributors.map((d) => [key(d._id), d]));

  const campaigns = pageRows.map(({ kind: k, doc: c, name, tab: t }) => {
    const r = retailerBy.get(key(c.merchantId));
    const base = {
      _id: c._id,
      kind: k,
      name,
      tab: t,
      status: c.status,
      retailer: { _id: c.merchantId, name: retailerName(r), city: r?.businessInfo?.city || null },
      distributor: r?.parentId ? { _id: r.parentId, name: label(distributorBy.get(key(r.parentId))) } : null,
      startDate: c.startDate,
      endDate: c.endDate,
      endingSoon: isEndingSoon({ tab: t, doc: c }),
    };
    if (k === 'instant_win') {
      const participations = scans.get(key(c._id))?.n || 0;
      return {
        ...base,
        scans: participations,
        qrScans: c.tracking?.qrCodesScanned || 0,
        allocated: c.allocated_scratch_cards || 0,
        used: c.used_scratch_cards || 0,
        redeemed: c.redeemed_scratch_cards || 0,
        noScans: t === 'active' && participations === 0,
      };
    }
    const e = entries.get(key(c._id));
    const w = winners.get(key(c._id));
    return {
      ...base,
      drawType: c.drawType,
      drawDate: nextDrawBy.get(key(c._id)) || c.revealDate || c.endDate,
      entries: e?.n || 0,
      eligible: e?.eligible || 0,
      entryTarget: c.entryTarget || null,
      winners: w?.n || 0,
      redeemed: w?.redeemed || 0,
      noScans: t === 'active' && !(e?.n),
    };
  });

  return {
    counts,
    kindCounts: { instant_win: rows.filter((r) => r.kind === 'instant_win' && r.tab === tab).length, lucky_draw: rows.filter((r) => r.kind === 'lucky_draw' && r.tab === tab).length },
    endingSoon: rows.filter(isEndingSoon).length,
    total: inTab.length,
    page: p,
    limit: l,
    campaigns,
  };
}
