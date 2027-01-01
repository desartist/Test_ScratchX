import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawRedrawRequest from '@/models/luckyDrawRedrawRequestModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { CAMPAIGN_STATUSES } from '@/lib/luckyDraw/constants';
import { maskEmail, maskPhone } from '@/lib/luckyDraw/display';
import { listAudit, recordAudit } from './auditService';
import { otherActiveDraws, withActiveSlot } from './activeSlotService';
import { changeEntryStatus, queryEntries } from './entryListService';
import { listRedrawRequests } from './redrawService';

// Entries sharing one network (client IP hash) this many times are flagged for a look.
const SHARED_IP_THRESHOLD = 3;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function merchantNames(ids) {
  const accounts = await Account.find({ _id: { $in: ids } }).select('name email businessInfo.businessName').lean();
  return new Map(accounts.map((a) => [String(a._id), a.businessInfo?.businessName || a.name || a.email || 'Retailer']));
}

/** Ids of the accounts whose name, business or email contains `term` (at most 200). */
export async function merchantsMatching(term) {
  const like = { $regex: escapeRegex(term), $options: 'i' };
  const found = await Account.find({ $or: [{ name: like }, { 'businessInfo.businessName': like }, { email: like }] }).select('_id').limit(200).lean();
  return found.map((m) => m._id);
}

/** Every Lucky Draw on the platform, with platform totals. Super Admin / Admin (LuckyDraws view). */
export async function listAllCampaigns({ q = '', status = '', page = 1, limit = 25 } = {}) {
  const filter = {};
  if (status) {
    if (!CAMPAIGN_STATUSES.includes(status)) throw new ValidationError('Choose a status from the list');
    filter.status = status;
  }
  if (String(q).trim()) {
    const term = String(q).trim();
    filter.$or = [{ name: { $regex: escapeRegex(term), $options: 'i' } }, { merchantId: { $in: await merchantsMatching(term) } }];
  }
  const size = Math.min(Math.max(1, Number(limit) || 25), 100);
  const current = Math.max(1, Math.floor(Number(page) || 1));

  const [campaigns, total, statusRows, entryTotal, winnerTotal, retailers, pendingRedraws] = await Promise.all([
    LuckyDrawCampaign.find(filter).select('-prizeTiers.imageUrl -bannerUrl').sort({ createdAt: -1 }).skip((current - 1) * size).limit(size).lean(),
    LuckyDrawCampaign.countDocuments(filter),
    LuckyDrawCampaign.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    LuckyDrawEntry.estimatedDocumentCount(),
    LuckyDrawWinner.countDocuments({ supersededAt: null }),
    LuckyDrawCampaign.distinct('merchantId'),
    LuckyDrawRedrawRequest.countDocuments({ status: 'pending' }),
  ]);
  const ids = campaigns.map((c) => c._id);
  const [entryRows, winnerRows, names] = await Promise.all([
    LuckyDrawEntry.aggregate([{ $match: { campaignId: { $in: ids } } }, { $group: { _id: '$campaignId', n: { $sum: 1 } } }]),
    LuckyDrawWinner.aggregate([{ $match: { campaignId: { $in: ids }, supersededAt: null } }, { $group: { _id: '$campaignId', n: { $sum: 1 } } }]),
    merchantNames(campaigns.map((c) => c.merchantId)),
  ]);
  const entries = new Map(entryRows.map((r) => [String(r._id), r.n]));
  const winners = new Map(winnerRows.map((r) => [String(r._id), r.n]));
  const byStatus = Object.fromEntries(statusRows.map((r) => [r._id, r.n]));

  return {
    stats: {
      campaigns: Object.values(byStatus).reduce((a, b) => a + b, 0),
      active: byStatus.active || 0,
      suspended: byStatus.suspended || 0,
      retailers: retailers.length,
      entries: entryTotal,
      winners: winnerTotal,
      pendingRedraws,
    },
    total,
    page: current,
    pages: Math.max(1, Math.ceil(total / size)),
    campaigns: campaigns.map((c) => ({
      _id: c._id,
      name: c.name,
      status: c.status,
      drawType: c.drawType,
      startDate: c.startDate,
      endDate: c.endDate,
      merchantId: c.merchantId,
      merchantName: names.get(String(c.merchantId)) || 'Retailer',
      storeCount: (c.assignedStores || []).length,
      entryCount: entries.get(String(c._id)) || 0,
      winnerCount: winners.get(String(c._id)) || 0,
      createdAt: c.createdAt,
    })),
  };
}

async function loadCampaign(campaignId) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findById(campaignId).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');
  return campaign;
}

/** One campaign for the Super Admin: retailer, stores, draws with their audit, winners (masked), requests, audit log. */
export async function getAdminCampaign(campaignId) {
  const campaign = await loadCampaign(campaignId);
  const [draws, winners, names, requests, audit, entryCount] = await Promise.all([
    LuckyDraw.find({ campaignId: campaign._id }).sort({ createdAt: -1 }).lean(),
    LuckyDrawWinner.find({ campaignId: campaign._id }).sort({ rank: 1, createdAt: 1 }).lean(),
    merchantNames([campaign.merchantId]),
    listRedrawRequests({ campaignId: campaign._id }),
    listAudit({ campaignId: campaign._id, limit: 100 }),
    LuckyDrawEntry.countDocuments({ campaignId: campaign._id }),
  ]);
  return {
    campaign: { ...campaign, merchantName: names.get(String(campaign.merchantId)) || 'Retailer', entryCount },
    draws,
    // Contact details stay masked even for admins; claim codes are not shown.
    winners: winners.map((w) => ({
      _id: w._id,
      rank: w.rank,
      prizeDescription: w.prizeDescription,
      customerName: w.customerName,
      customerPhone: maskPhone(w.customerPhone),
      customerEmail: maskEmail(w.customerEmail),
      entryCode: w.entryCode,
      storeName: w.storeName,
      status: w.status,
      workflowStatus: w.workflowStatus || 'selected',
      hiddenUntilReveal: !!w.hiddenUntilReveal,
      supersededAt: w.supersededAt || null,
      replacesWinnerId: w.replacesWinnerId || null,
      createdAt: w.createdAt,
    })),
    redrawRequests: requests,
    audit,
  };
}

/**
 * Entries for investigation. `suspicious` keeps only entries that share a network (3+ from one
 * client IP hash) or an email used with more than one mobile number; every row says why.
 */
export async function getAdminEntries(campaignId, { suspicious = false, ...filters } = {}) {
  const campaign = await loadCampaign(campaignId);
  const [ipRows, emailRows] = await Promise.all([
    LuckyDrawEntry.aggregate([
      { $match: { campaignId: campaign._id, clientIpHash: { $type: 'string' } } },
      { $group: { _id: '$clientIpHash', n: { $sum: 1 } } },
      { $match: { n: { $gte: SHARED_IP_THRESHOLD } } },
    ]),
    LuckyDrawEntry.aggregate([
      { $match: { campaignId: campaign._id, customerEmail: { $type: 'string' } } },
      { $group: { _id: '$customerEmail', phones: { $addToSet: '$customerPhone' } } },
      { $match: { 'phones.1': { $exists: true } } },
    ]),
  ]);
  const sharedIps = new Map(ipRows.map((r) => [r._id, r.n]));
  const sharedEmails = new Map(emailRows.map((r) => [r._id, r.phones.length]));
  const extraFilter = suspicious ? { $or: [{ clientIpHash: { $in: [...sharedIps.keys()] } }, { customerEmail: { $in: [...sharedEmails.keys()] } }] } : null;

  const result = await queryEntries(campaign, filters, {
    extraFilter,
    decorate: (row, raw) => {
      const flags = [];
      if (raw.clientIpHash && sharedIps.has(raw.clientIpHash)) flags.push(`${sharedIps.get(raw.clientIpHash)} entries from one network`);
      if (raw.customerEmail && sharedEmails.has(raw.customerEmail)) flags.push(`Email used with ${sharedEmails.get(raw.customerEmail)} mobile numbers`);
      if (raw.source === 'qr' && raw.verificationMode && !raw.mobileVerified && !raw.emailVerified) flags.push('Not verified');
      return { ...row, customerPhone: maskPhone(row.customerPhone), customerEmail: maskEmail(row.customerEmail), flags };
    },
  });
  return { ...result, suspiciousGroups: { sharedNetworks: sharedIps.size, sharedEmails: sharedEmails.size } };
}

/** A Super Admin disqualifies (or reinstates) an entry while investigating; audited like the owner's. */
export async function adminSetEntryStatus(campaignId, entryId, { status, reason, account }) {
  const campaign = await loadCampaign(campaignId);
  return changeEntryStatus(campaign, entryId, { status, reason, account });
}

/** Stops entries and draws for a campaign until a Super Admin lifts it. */
export async function suspendCampaign(campaignId, { reason, account, now = new Date() }) {
  const campaign = await loadCampaign(campaignId);
  const text = String(reason || '').trim();
  if (!text) throw new ValidationError('Say why the Lucky Draw is suspended');
  if (text.length > 300) throw new ValidationError('Keep the reason under 300 characters');
  if (!['draft', 'active', 'paused'].includes(campaign.status)) throw new ConflictError(`A Lucky Draw that is ${campaign.status} cannot be suspended`);

  const updated = await LuckyDrawCampaign.findOneAndUpdate(
    { _id: campaign._id, status: campaign.status },
    { $set: { status: 'suspended', suspendedAt: now, suspendReason: text, suspendedFromStatus: campaign.status } },
    { new: true },
  ).lean();
  if (!updated) throw new ConflictError('This Lucky Draw just changed. Refresh and try again.');
  await recordAudit({ campaignId: campaign._id, merchantId: campaign.merchantId, action: 'campaign_suspended', actorAccountId: account._id, actorRole: account.role, reason: text, details: { from: campaign.status } });
  return updated;
}

/**
 * Lifts a suspension: the campaign goes back to the status it had. A draw that was active comes back
 * paused when the retailer has started another one meanwhile (only one can be active): heldPaused.
 */
export async function unsuspendCampaign(campaignId, { reason = '', account, now = new Date() }) {
  const campaign = await loadCampaign(campaignId);
  if (campaign.status !== 'suspended') throw new ConflictError('This Lucky Draw is not suspended');
  let back = ['draft', 'active', 'paused'].includes(campaign.suspendedFromStatus) ? campaign.suspendedFromStatus : 'paused';
  const lift = (extra = {}) =>
    LuckyDrawCampaign.findOneAndUpdate(
      { _id: campaign._id, status: 'suspended' },
      { $set: { status: back, suspendedAt: null, suspendReason: null, suspendedFromStatus: null, ...extra } },
      { new: true },
    ).lean();

  const { merchantId } = campaign;
  let heldPaused = false;
  let updated;
  // Once its entries have closed an active draw needs no place.
  if (back === 'active' && new Date(campaign.endDate) > now) {
    heldPaused = (await otherActiveDraws(merchantId, campaign._id, now)).length > 0;
    if (!heldPaused) {
      try {
        updated = await withActiveSlot({ merchantId, campaignId: campaign._id, now }, lift);
      } catch (error) {
        if (error.code !== 'ANOTHER_DRAW_ACTIVE') throw error;
        heldPaused = true;
      }
    }
    if (heldPaused) {
      back = 'paused';
      updated = await lift();
    }
  } else {
    updated = await lift();
  }
  if (!updated) throw new ConflictError('This Lucky Draw just changed. Refresh and try again.');
  await recordAudit({ campaignId: campaign._id, merchantId: campaign.merchantId, action: 'campaign_unsuspended', actorAccountId: account._id, actorRole: account.role, reason: String(reason || '').trim() || null, details: { to: back } });
  return { ...updated, heldPaused };
}
