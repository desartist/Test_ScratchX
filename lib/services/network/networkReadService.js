/**
 * Read-only views of a network for the Super Distributor screens (and Super_Admin looking
 * at one Super Distributor). Every query starts from scope.filters (scope.js), so nothing
 * outside the network can be returned.
 *
 * Privacy (docs/super-distributor.md, section 2): retailer and lead contact details are
 * always masked here; shopper/customer data is never read at all; campaigns appear only
 * as counts.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Lead, { LEAD_STATUSES } from '@/models/leadModel';
import { WON_LEAD_STATUSES, CLOSED_LEAD_STATUSES, MEETING_LEAD_STATUSES, currentLeadStatus, expandLeadStatusFilter } from '@/lib/leadStages';
import Region from '@/models/regionModel';
import Territory from '@/models/territoryModel';
import { maskEmail, maskMobile, maskName } from '@/lib/maskPII';
import { ValidationError } from '@/lib/errors';
import Task from '@/models/taskModel';
import { assertInScope } from './scope';
import { istMonth, networkSettings } from './metrics';
import { renewalState } from './renewalService';
import { currentSubscriptions, isPaying, campaignActivity, EMPTY_ACTIVITY, retailerName, lastCustomerActivity } from './retailerStatus';

const DAY = 24 * 60 * 60 * 1000;
const label = (a) => a?.profile?.companyName || a?.name || a?.email || '—';
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Narrows a scope filter. Always $and, never a spread: a spread could overwrite a field the
// scope itself restricts (e.g. _id or parentId) and widen the query.
const within = (scopeFilter, ...extra) => ({ $and: [scopeFilter, ...extra.filter(Boolean)] });
const oid = (id) => new mongoose.Types.ObjectId(String(id));

// CSV exports pass `limit: ALL_ROWS`. It is a Symbol, so a query string can never ask for it.
export const ALL_ROWS = Symbol('all rows');
function paging({ page, limit }) {
  if (limit === ALL_ROWS) return { page: 1, limit: Number.MAX_SAFE_INTEGER };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  return { page: p, limit: l };
}

async function countBy(filter, field) {
  const rows = await Account.aggregate([{ $match: filter }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

// ─── Distributors ─────────────────────────────────────────────────────────────

export async function listNetworkDistributors(scope, { q = '', status = '', onlyId = null } = {}) {
  const rx = q ? new RegExp(escapeRx(q), 'i') : null;
  const query = within(
    scope.filters.distributors,
    status && { status },
    rx && { $or: [{ name: rx }, { email: rx }, { 'profile.companyName': rx }] },
    onlyId && { _id: oid(onlyId) }
  );
  const distributors = await Account.find(query)
    .select('name email phone status profile.companyName profile.territory createdAt')
    .sort({ name: 1 })
    .lean();
  const ids = distributors.map((d) => d._id);
  const [retailers, executives, leads, territories] = await Promise.all([
    countBy(within(scope.filters.merchants, { parentId: { $in: ids } }), 'parentId'),
    countBy(within(scope.filters.salesExecutives, { parentId: { $in: ids } }), 'parentId'),
    Lead.aggregate([
      { $match: within(scope.filters.leads, { distributorId: { $in: ids } }) },
      {
        $group: {
          _id: '$distributorId',
          open: { $sum: { $cond: [{ $in: ['$status', [...CLOSED_LEAD_STATUSES, 'Not Interested']] }, 0, 1] } },
          converted: { $sum: { $cond: [{ $in: ['$status', WON_LEAD_STATUSES] }, 1, 0] } },
        },
      },
    ]),
    Territory.aggregate([
      { $match: within(scope.filters.territories, { distributorId: { $in: ids }, status: 'active' }) },
      { $group: { _id: '$distributorId', n: { $sum: 1 } } },
    ]),
  ]);
  const leadsBy = new Map(leads.map((r) => [String(r._id), r]));
  const territoriesBy = new Map(territories.map((r) => [String(r._id), r.n]));

  // Paying retailers per distributor (D2).
  const merchants = await Account.find(within(scope.filters.merchants, { parentId: { $in: ids } })).select('_id parentId').lean();
  const subs = await currentSubscriptions(merchants.map((m) => m._id));
  const payingBy = new Map();
  for (const m of merchants) {
    if (isPaying(subs.get(String(m._id)))) payingBy.set(String(m.parentId), (payingBy.get(String(m.parentId)) || 0) + 1);
  }

  return distributors.map((d) => {
    const id = String(d._id);
    return {
      _id: d._id,
      name: d.name,
      companyName: d.profile?.companyName || null,
      email: d.email,
      phone: d.phone || null,
      status: d.status,
      joinedAt: d.createdAt,
      retailerCount: retailers.get(id) || 0,
      payingRetailerCount: payingBy.get(id) || 0,
      salesExecutiveCount: executives.get(id) || 0,
      openLeadCount: leadsBy.get(id)?.open || 0,
      convertedLeadCount: leadsBy.get(id)?.converted || 0,
      territoryCount: territoriesBy.get(id) || 0,
    };
  });
}

export async function getNetworkDistributor(scope, distributorId) {
  await assertInScope(scope, 'distributor', distributorId);
  const [row] = await listNetworkDistributors(scope, { onlyId: distributorId });
  const [territories, salesExecutives, leadStatus, recent] = await Promise.all([
    Territory.find(within(scope.filters.territories, { distributorId: oid(distributorId) })).select('name cities pincodes status regionId').sort({ name: 1 }).lean(),
    listNetworkSalesExecutives(scope, { distributorId }),
    Lead.aggregate([
      { $match: within(scope.filters.leads, { distributorId: oid(distributorId) }) },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
    listNetworkRetailers(scope, { distributorId, limit: 10 }),
  ]);
  const byStatus = new Map();
  for (const r of leadStatus) byStatus.set(currentLeadStatus(r._id), (byStatus.get(currentLeadStatus(r._id)) || 0) + r.n);
  return {
    distributor: row,
    territories,
    salesExecutives,
    leadPipeline: LEAD_STATUSES.map((status) => ({ status, count: byStatus.get(status) || 0 })),
    recentRetailers: recent.retailers,
  };
}

// ─── Sales Executives ─────────────────────────────────────────────────────────

export async function listNetworkSalesExecutives(scope, { distributorId, now = new Date() } = {}) {
  if (distributorId) await assertInScope(scope, 'distributor', distributorId);
  const query = within(scope.filters.salesExecutives, distributorId && { parentId: oid(distributorId) });
  const executives = await Account.find(query).select('name email phone status parentId createdAt').sort({ name: 1 }).lean();
  const ids = executives.map((e) => e._id);
  const [distributors, retailers, leads] = await Promise.all([
    Account.find({ _id: { $in: executives.map((e) => e.parentId) } }).select('name email profile.companyName').lean(),
    countBy(within(scope.filters.merchants, { assignedSalesExecutiveId: { $in: ids } }), 'assignedSalesExecutiveId'),
    Lead.aggregate([
      { $match: within(scope.filters.leads, { assignedTo: { $in: ids } }) },
      {
        $group: {
          _id: '$assignedTo',
          total: { $sum: 1 },
          demos: { $sum: { $cond: [{ $in: ['$status', [...MEETING_LEAD_STATUSES, 'Demo Scheduled', 'Demo Done']] }, 1, 0] } },
          converted: { $sum: { $cond: [{ $in: ['$status', WON_LEAD_STATUSES] }, 1, 0] } },
          // Open leads whose follow-up date has passed (productivity for the Super Distributor).
          overdue: {
            $sum: {
              $cond: [
                { $and: [{ $lt: ['$nextFollowUpDate', now] }, { $gt: ['$nextFollowUpDate', null] }, { $not: [{ $in: ['$status', [...CLOSED_LEAD_STATUSES, 'Not Interested']] }] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);
  // Tasks closed this IST month per executive, and how many on time.
  const monthStart = istMonth(now).start;
  const taskRows = await Task.aggregate([
    { $match: { assignedTo: { $in: ids }, status: 'done', completedAt: { $gte: monthStart } } },
    { $group: { _id: '$assignedTo', done: { $sum: 1 }, onTime: { $sum: { $cond: ['$onTime', 1, 0] } } } },
  ]);
  const tasksBy = new Map(taskRows.map((r) => [String(r._id), r]));
  const distributorBy = new Map(distributors.map((d) => [String(d._id), d]));
  const leadsBy = new Map(leads.map((r) => [String(r._id), r]));
  return executives.map((e) => {
    const t = tasksBy.get(String(e._id));
    const l = leadsBy.get(String(e._id));
    return {
      _id: e._id,
      name: e.name,
      email: e.email,
      status: e.status,
      distributor: { _id: e.parentId, name: label(distributorBy.get(String(e.parentId))) },
      retailerCount: retailers.get(String(e._id)) || 0,
      leadCount: l?.total || 0,
      demoCount: l?.demos || 0,
      convertedCount: l?.converted || 0,
      conversionRate: l?.total ? Math.round((l.converted / l.total) * 1000) / 10 : null,
      overdueFollowUps: l?.overdue || 0,
      tasksDone: t?.done || 0,
      onTimeRate: t?.done ? Math.round((t.onTime / t.done) * 1000) / 10 : null,
    };
  });
}

// ─── Retailers ────────────────────────────────────────────────────────────────

const TABS = ['all', 'awaiting_first_campaign', 'renewals', 'at_risk', 'expired'];

async function territoryFilter(scope, territoryId) {
  await assertInScope(scope, 'territory', territoryId);
  const territory = await Territory.findById(territoryId).select('cities pincodes').lean();
  const or = [
    ...(territory.pincodes.length ? [{ 'businessInfo.pincode': { $in: territory.pincodes } }] : []),
    ...territory.cities.map((c) => ({ 'businessInfo.city': new RegExp(`^${escapeRx(c.name)}$`, 'i') })),
  ];
  return or.length ? { $or: or } : { _id: { $in: [] } };
}

/**
 * Retailers in the network, contact details masked.
 * tab: all | awaiting_first_campaign (paying, no campaign activity) | renewals (plan ends within
 * 30 days; grouped 7/15/30) | at_risk (paying, has run a campaign, no customer activity in
 * `atRiskInactiveDays`) | expired (plan ended and not renewed; "in grace" for the first
 * `renewalGraceDays`). See renewalService.
 */
export async function listNetworkRetailers(
  scope,
  { distributorId, salesExecutiveId, territoryId, tab = 'all', q = '', page, limit, now = new Date() } = {}
) {
  if (!TABS.includes(tab)) throw new ValidationError(`tab must be one of ${TABS.join(', ')}`);
  if (distributorId) await assertInScope(scope, 'distributor', distributorId);
  if (salesExecutiveId) await assertInScope(scope, 'salesExecutive', salesExecutiveId);
  const rx = q ? new RegExp(escapeRx(q), 'i') : null;
  const query = within(
    scope.filters.merchants,
    distributorId && { parentId: oid(distributorId) },
    salesExecutiveId && { assignedSalesExecutiveId: oid(salesExecutiveId) },
    territoryId && (await territoryFilter(scope, territoryId)),
    rx && { $or: [{ 'profile.storeName': rx }, { 'businessInfo.businessName': rx }, { name: rx }, { 'businessInfo.city': rx }] }
  );

  const merchants = await Account.find(query)
    .select('name email phone status parentId assignedSalesExecutiveId profile.storeName profile.phoneNumber businessInfo.businessName businessInfo.city businessInfo.pincode createdAt')
    .sort({ createdAt: -1 })
    .lean();
  const ids = merchants.map((m) => m._id);
  const [subs, activity, settings] = await Promise.all([currentSubscriptions(ids), campaignActivity(ids), networkSettings()]);

  let rows = merchants.map((m) => {
    const sub = subs.get(String(m._id)) || null;
    const validUntil = sub?.unlimitedScratches?.validUntil || null;
    return {
      merchant: m,
      sub,
      validUntil,
      paying: isPaying(sub, now),
      activity: activity.get(String(m._id)) || EMPTY_ACTIVITY,
      renewal: renewalState(sub, { now, graceDays: settings.renewalGraceDays }),
    };
  });
  // Customer activity only matters for paying retailers that have run a campaign.
  const watched = rows.filter((r) => r.paying && r.activity.activated);
  const lastSeen = await lastCustomerActivity(watched.map((r) => r.merchant._id));
  const riskSince = new Date(now.getTime() - settings.atRiskInactiveDays * DAY);
  for (const r of rows) {
    r.lastCustomerActivityAt = lastSeen.get(String(r.merchant._id)) || null;
    r.atRisk = r.paying && r.activity.activated && (!r.lastCustomerActivityAt || r.lastCustomerActivityAt < riskSince);
  }
  const isDue = (r) => ['due_7', 'due_15', 'due_30'].includes(r.renewal.group);
  const isEnded = (r) => ['grace', 'lapsed'].includes(r.renewal.group);
  const counts = {
    all: rows.length,
    awaiting_first_campaign: rows.filter((r) => r.paying && !r.activity.activated).length,
    renewals: rows.filter(isDue).length,
    at_risk: rows.filter((r) => r.atRisk).length,
    expired: rows.filter(isEnded).length,
    renewalGroups: {
      due_7: rows.filter((r) => r.renewal.group === 'due_7').length,
      due_15: rows.filter((r) => r.renewal.group === 'due_15').length,
      due_30: rows.filter((r) => r.renewal.group === 'due_30').length,
      grace: rows.filter((r) => r.renewal.group === 'grace').length,
      lapsed: rows.filter((r) => r.renewal.group === 'lapsed').length,
    },
  };
  if (tab === 'awaiting_first_campaign') rows = rows.filter((r) => r.paying && !r.activity.activated);
  if (tab === 'renewals') rows = rows.filter(isDue).sort((a, b) => new Date(a.validUntil) - new Date(b.validUntil));
  if (tab === 'at_risk') rows = rows.filter((r) => r.atRisk).sort((a, b) => (a.lastCustomerActivityAt || 0) - (b.lastCustomerActivityAt || 0));
  if (tab === 'expired') rows = rows.filter(isEnded).sort((a, b) => new Date(b.validUntil) - new Date(a.validUntil));

  const { page: p, limit: l } = paging({ page, limit });
  const pageRows = rows.slice((p - 1) * l, p * l);
  const people = await Account.find({
    _id: { $in: [...pageRows.map((r) => r.merchant.parentId), ...pageRows.map((r) => r.merchant.assignedSalesExecutiveId)].filter(Boolean) },
  })
    .select('name email profile.companyName')
    .lean();
  const personBy = new Map(people.map((a) => [String(a._id), a]));

  return {
    counts,
    total: rows.length,
    page: p,
    limit: l,
    retailers: pageRows.map(({ merchant: m, sub, validUntil, paying, activity: a, renewal, atRisk, lastCustomerActivityAt }) => ({
      _id: m._id,
      businessName: retailerName(m),
      // Masked unless ScratchX authorized this Super Distributor to see contacts (P1 step 14).
      ownerName: scope.contactsVisible ? m.name || null : maskName(m.name),
      phone: scope.contactsVisible ? m.phone || m.profile?.phoneNumber || null : maskMobile(m.phone || m.profile?.phoneNumber),
      email: scope.contactsVisible ? m.email || null : maskEmail(m.email),
      city: m.businessInfo?.city || null,
      status: m.status,
      distributor: m.parentId ? { _id: m.parentId, name: label(personBy.get(String(m.parentId))) } : null,
      salesExecutive: m.assignedSalesExecutiveId
        ? { _id: m.assignedSalesExecutiveId, name: personBy.get(String(m.assignedSalesExecutiveId))?.name || '—' }
        : null,
      plan: sub?.planType || null,
      subscriptionStatus: sub?.status || 'none',
      validUntil,
      paying,
      campaigns: { instantWinActive: a.instantWinActive, instantWinLive: a.instantWinLive, luckyDraws: a.luckyDraws },
      activated: a.activated,
      renewal: { daysLeft: renewal.daysLeft, group: renewal.group },
      atRisk,
      lastCustomerActivityAt,
      joinedAt: m.createdAt,
    })),
  };
}

// ─── Leads ────────────────────────────────────────────────────────────────────

export async function listNetworkLeads(scope, { distributorId, salesExecutiveId, status, q = '', page, limit } = {}) {
  if (distributorId) await assertInScope(scope, 'distributor', distributorId);
  if (salesExecutiveId) await assertInScope(scope, 'salesExecutive', salesExecutiveId);
  if (status && status !== 'open' && !LEAD_STATUSES.includes(currentLeadStatus(status))) throw new ValidationError('Unknown lead status');
  const rx = q ? new RegExp(escapeRx(q), 'i') : null;
  const query = within(
    scope.filters.leads,
    distributorId && { distributorId: oid(distributorId) },
    salesExecutiveId && { assignedTo: oid(salesExecutiveId) },
    status && { status: { $in: expandLeadStatusFilter([status]) } },
    rx && { $or: [{ businessName: rx }, { city: rx }] }
  );
  const { page: p, limit: l } = paging({ page, limit });
  const [total, leads, byStatus] = await Promise.all([
    Lead.countDocuments(query),
    Lead.find(query)
      .select('businessName ownerName phone email businessCategory city state status distributorId assignedTo nextFollowUpDate createdAt')
      .sort({ createdAt: -1 })
      .skip((p - 1) * l)
      .limit(l)
      .lean(),
    Lead.aggregate([{ $match: scope.filters.leads }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const people = await Account.find({ _id: { $in: [...leads.map((x) => x.distributorId), ...leads.map((x) => x.assignedTo)].filter(Boolean) } })
    .select('name email profile.companyName')
    .lean();
  const personBy = new Map(people.map((a) => [String(a._id), a]));
  const statusCount = new Map();
  for (const r of byStatus) statusCount.set(currentLeadStatus(r._id), (statusCount.get(currentLeadStatus(r._id)) || 0) + r.n);
  return {
    total,
    page: p,
    limit: l,
    pipeline: LEAD_STATUSES.map((s) => ({ status: s, count: statusCount.get(s) || 0 })),
    leads: leads.map((lead) => ({
      _id: lead._id,
      businessName: lead.businessName,
      ownerName: scope.contactsVisible ? lead.ownerName || null : maskName(lead.ownerName),
      phone: scope.contactsVisible ? lead.phone || null : maskMobile(lead.phone),
      email: scope.contactsVisible ? lead.email || null : maskEmail(lead.email),
      businessCategory: lead.businessCategory || null,
      city: lead.city || null,
      status: currentLeadStatus(lead.status),
      distributor: { _id: lead.distributorId, name: label(personBy.get(String(lead.distributorId))) },
      salesExecutive: lead.assignedTo ? { _id: lead.assignedTo, name: personBy.get(String(lead.assignedTo))?.name || '—' } : null,
      nextFollowUpDate: lead.nextFollowUpDate || null,
      createdAt: lead.createdAt,
    })),
  };
}

// ─── Region and territories ───────────────────────────────────────────────────

export async function getNetworkRegion(scope) {
  const region = await Region.findOne(scope.filters.regions).lean();
  const sd = scope.superDistributorId
    ? await Account.findById(scope.superDistributorId)
        .select('name email profile.companyName profile.appointmentStart profile.appointmentEnd profile.agreementDocUrl')
        .lean()
    : null;
  return {
    region: region ? { _id: region._id, name: region.name, code: region.code, states: region.states, districts: region.districts, exclusive: region.exclusive, status: region.status } : null,
    appointment: sd
      ? {
          companyName: sd.profile?.companyName || null,
          start: sd.profile?.appointmentStart || null,
          end: sd.profile?.appointmentEnd || null,
          agreementDocUrl: sd.profile?.agreementDocUrl || null,
        }
      : null,
  };
}

export async function listNetworkTerritories(scope) {
  const territories = await Territory.find(scope.filters.territories).sort({ status: 1, name: 1 }).lean();
  const distributors = await Account.find({ _id: { $in: territories.map((t) => t.distributorId).filter(Boolean) } })
    .select('name email profile.companyName')
    .lean();
  const byId = new Map(distributors.map((d) => [String(d._id), d]));
  return territories.map((t) => ({
    _id: t._id,
    name: t.name,
    cities: t.cities,
    pincodes: t.pincodes,
    status: t.status,
    distributor: t.distributorId ? { _id: t.distributorId, name: label(byId.get(String(t.distributorId))) } : null,
  }));
}
