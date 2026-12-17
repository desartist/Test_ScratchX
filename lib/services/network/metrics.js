/**
 * Network metrics: the only place the dashboard, revenue page, reports and (step 6)
 * scorecards get their numbers, so they always agree. Definitions are D1-D5 in
 * docs/super-distributor.md ("Metric definitions"). Months are IST calendar months.
 *
 *  D1 MRR: for each non-trial subscription active in the month, its successful plan
 *     payment amount ÷ 12. "Active in the month" = [purchaseDate, min(validUntil,
 *     cancelledAt)] overlaps the month (a renewal cancels the old subscription, so it
 *     isn't counted twice). ARR = MRR × 12. Growth = this MRR vs the comparison month's.
 *     A subscription with no successful payment (assigned from a distributor's licences)
 *     counts at its plan's list price before GST (lib/network/planPrices.js);
 *     `listPricedSubscriptions` says how many.
 *  D2 Paying retailer: current subscription "active" (not trial) and validUntil in the future.
 *  D3 Active distributor: status active and, in the last `activeWindowDays`, at least one
 *     successful retailer payment or one newly paying retailer.
 *  D4 Activation: paying retailers with an Instant Win campaign active/ended or a Lucky Draw
 *     past draft, ÷ all paying retailers.
 *  D5 Renewal rate: subscriptions whose validUntil falls in the period and that were followed
 *     by another non-trial subscription for the same retailer by validUntil + renewalGraceDays,
 *     ÷ all subscriptions whose validUntil falls in the period.
 */
import Task from '@/models/taskModel';
import SupportTicket from '@/models/supportTicketModel';
import Account from '@/models/accountModel';
import Subscription from '@/models/subscriptionModel';
import Payment from '@/models/paymentModel';
import ApprovalRequest from '@/models/approvalRequestModel';
import Lead from '@/models/leadModel';
import Territory from '@/models/territoryModel';
import { getPlatformSettings } from '@/lib/services/platformSettingsService';
import { ValidationError } from '@/lib/errors';
import { planListPrice } from '@/lib/network/planPrices';
import { NETWORK_SETTING_DEFAULTS } from '@/lib/network/scorecardConfig';
import { WON_LEAD_STATUSES, currentLeadStatus } from '@/lib/leadStages';
import { currentSubscriptions, isPaying, campaignActivity, EMPTY_ACTIVITY, retailerName, lastCustomerActivity } from './retailerStatus';

const DAY = 24 * 60 * 60 * 1000;
const IST = 330 * 60 * 1000;

export const NETWORK_DEFAULTS = Object.freeze(NETWORK_SETTING_DEFAULTS);

/** PlatformSettings.network over the defaults (unset weights fall back to the spec's). */
export async function networkSettings() {
  const settings = await getPlatformSettings().catch(() => null);
  const stored = settings?.network?.toObject?.() || settings?.network || {};
  const clean = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== null && v !== undefined));
  return { ...NETWORK_SETTING_DEFAULTS, ...clean };
}

// ─── IST calendar ─────────────────────────────────────────────────────────────

function istYearMonth(date) {
  const d = new Date(date.getTime() + IST);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
}

/** The IST month containing `date` shifted by `offset` months: { key: 'YYYY-MM', start, end } (end exclusive). */
export function istMonth(date, offset = 0) {
  const { y, m } = istYearMonth(date);
  const start = new Date(Date.UTC(y, m + offset, 1) - IST);
  const end = new Date(Date.UTC(y, m + offset + 1, 1) - IST);
  const { y: ky, m: km } = istYearMonth(start);
  return { key: `${ky}-${String(km + 1).padStart(2, '0')}`, start, end };
}

/** 'YYYY-MM' -> the IST month, or throws. */
export function istMonthFromKey(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new ValidationError('Month must look like 2026-12');
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  return { key: monthKey, start: new Date(Date.UTC(y, m, 1) - IST), end: new Date(Date.UTC(y, m + 1, 1) - IST) };
}

export const PERIODS = ['this_month', 'last_month', 'quarter'];

/**
 * The period being looked at, its comparison period, and the month whose MRR represents it.
 *  this_month: month so far, vs last month.   last_month: vs the month before.
 *  quarter: IST calendar quarter so far, vs the previous quarter (MRR: current month vs 3 months earlier).
 */
export function resolvePeriod(period = 'this_month', now = new Date()) {
  if (!PERIODS.includes(period)) throw new ValidationError(`period must be one of ${PERIODS.join(', ')}`);
  if (period === 'this_month') {
    return { period, start: istMonth(now).start, end: now, prevStart: istMonth(now, -1).start, prevEnd: istMonth(now).start, mrrMonth: istMonth(now), prevMrrMonth: istMonth(now, -1) };
  }
  if (period === 'last_month') {
    return { period, start: istMonth(now, -1).start, end: istMonth(now).start, prevStart: istMonth(now, -2).start, prevEnd: istMonth(now, -1).start, mrrMonth: istMonth(now, -1), prevMrrMonth: istMonth(now, -2) };
  }
  const { m } = istYearMonth(now);
  const back = m % 3; // months since the quarter started
  return {
    period,
    start: istMonth(now, -back).start,
    end: now,
    prevStart: istMonth(now, -back - 3).start,
    prevEnd: istMonth(now, -back).start,
    mrrMonth: istMonth(now),
    prevMrrMonth: istMonth(now, -3),
  };
}

// ─── Raw data for a set of retailers ──────────────────────────────────────────

const key = (id) => String(id);

async function loadRetailerFinance(merchantIds) {
  if (!merchantIds.length) return { subs: [], payments: [] };
  const [subs, payments] = await Promise.all([
    Subscription.find({ ownerType: 'merchant', ownerId: { $in: merchantIds }, status: { $ne: 'trial' } })
      .select('ownerId status planType purchaseDate createdAt cancelledAt unlimitedScratches.validUntil')
      .lean(),
    Payment.find({ merchantId: { $in: merchantIds }, status: 'success' })
      .select('merchantId subscriptionId amount createdAt updatedAt')
      .lean(),
  ]);
  return { subs, payments };
}

const subStart = (s) => new Date(s.purchaseDate || s.createdAt);
function subEnd(s) {
  const until = s.unlimitedScratches?.validUntil ? new Date(s.unlimitedScratches.validUntil) : null;
  const cancelled = s.cancelledAt ? new Date(s.cancelledAt) : null;
  if (until && cancelled) return until < cancelled ? until : cancelled;
  return until || cancelled;
}
const paidAt = (p) => new Date(p.createdAt || p.updatedAt);

/** D1 for one IST month, plus how many active subscriptions were valued at list price. */
export function mrrForMonth({ subs, payments }, month) {
  const paidBySub = new Map();
  for (const p of payments) {
    if (!p.subscriptionId) continue;
    paidBySub.set(key(p.subscriptionId), (paidBySub.get(key(p.subscriptionId)) || 0) + (p.amount || 0));
  }
  let mrr = 0;
  let listPriced = 0;
  for (const s of subs) {
    const end = subEnd(s);
    if (!end || subStart(s) >= month.end || end <= month.start) continue;
    let value = paidBySub.get(key(s._id)) || 0;
    if (!value) {
      value = planListPrice(s.planType);
      listPriced += 1;
    }
    mrr += value / 12;
  }
  return { mrr: Math.round(mrr), listPricedSubscriptions: listPriced };
}

/** Plan payments for a retailer's first subscription are "new"; later ones "renewal"; payments with no subscription "add-on". */
function classifyPayments({ subs, payments }) {
  const firstSubByMerchant = new Map();
  for (const s of [...subs].sort((a, b) => subStart(a) - subStart(b))) {
    if (!firstSubByMerchant.has(key(s.ownerId))) firstSubByMerchant.set(key(s.ownerId), key(s._id));
  }
  return payments.map((p) => ({
    ...p,
    kind: !p.subscriptionId ? 'addon' : firstSubByMerchant.get(key(p.merchantId)) === key(p.subscriptionId) ? 'new' : 'renewal',
  }));
}

function sumIn(payments, start, end) {
  return payments.reduce((total, p) => (paidAt(p) >= start && paidAt(p) < end ? total + (p.amount || 0) : total), 0);
}

/** Retailers whose first non-trial subscription started in [start, end). */
function newPayingIn(subs, start, end) {
  const first = new Map();
  for (const s of subs) {
    const t = subStart(s);
    if (!first.has(key(s.ownerId)) || t < first.get(key(s.ownerId))) first.set(key(s.ownerId), t);
  }
  return new Set([...first.entries()].filter(([, t]) => t >= start && t < end).map(([id]) => id));
}

/** D5: { due, renewed, rate } for subscriptions whose validUntil falls in [start, end). */
export function renewalRate(subs, start, end, graceDays = NETWORK_DEFAULTS.renewalGraceDays) {
  const byMerchant = new Map();
  for (const s of subs) {
    if (!byMerchant.has(key(s.ownerId))) byMerchant.set(key(s.ownerId), []);
    byMerchant.get(key(s.ownerId)).push(s);
  }
  let due = 0;
  let renewed = 0;
  for (const s of subs) {
    const until = s.unlimitedScratches?.validUntil ? new Date(s.unlimitedScratches.validUntil) : null;
    if (!until || until < start || until >= end) continue;
    due += 1;
    const deadline = new Date(until.getTime() + graceDays * DAY);
    const followed = byMerchant
      .get(key(s.ownerId))
      .some((other) => key(other._id) !== key(s._id) && subStart(other) > subStart(s) && subStart(other) <= deadline);
    if (followed) renewed += 1;
  }
  return { due, renewed, rate: due ? Math.round((renewed / due) * 1000) / 10 : null };
}

const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const growth = (now, before) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);

// ─── The network ──────────────────────────────────────────────────────────────

async function loadNetwork(scope) {
  const [distributors, merchants, salesExecutives] = await Promise.all([
    Account.find(scope.filters.distributors).select('name email status profile.companyName createdAt').lean(),
    Account.find(scope.filters.merchants).select('_id parentId assignedSalesExecutiveId name email status profile.storeName businessInfo.businessName businessInfo.city createdAt').lean(),
    Account.countDocuments(scope.filters.salesExecutives),
  ]);
  return { distributors, merchants, salesExecutives };
}

/**
 * Everything the dashboard needs for one scope and period. Pass `now` in tests.
 */
export async function computeNetworkMetrics(scope, { period = 'this_month', now = new Date() } = {}) {
  const p = resolvePeriod(period, now);
  const settings = await networkSettings();
  const { distributors, merchants, salesExecutives } = await loadNetwork(scope);
  const merchantIds = merchants.map((m) => m._id);
  const finance = await loadRetailerFinance(merchantIds);
  const [current, activity] = await Promise.all([currentSubscriptions(merchantIds), campaignActivity(merchantIds)]);

  // D1
  const mrrNow = mrrForMonth(finance, p.mrrMonth);
  const mrrBefore = mrrForMonth(finance, p.prevMrrMonth);

  // D2 / D4
  const paying = merchants.filter((m) => isPaying(current.get(key(m._id)), now));
  const activated = paying.filter((m) => (activity.get(key(m._id)) || EMPTY_ACTIVITY).activated);
  const newPaying = newPayingIn(finance.subs, p.start, p.end);

  // D3
  const windowStart = new Date(now.getTime() - settings.activeWindowDays * DAY);
  const merchantParent = new Map(merchants.map((m) => [key(m._id), key(m.parentId)]));
  const recentlyActive = new Set();
  for (const pay of finance.payments) if (paidAt(pay) >= windowStart && paidAt(pay) <= now) recentlyActive.add(merchantParent.get(key(pay.merchantId)));
  for (const id of newPayingIn(finance.subs, windowStart, now)) recentlyActive.add(merchantParent.get(id));
  const isActiveDistributor = (d) => d.status === 'active' && recentlyActive.has(key(d._id));
  const activeDistributors = distributors.filter(isActiveDistributor);

  // D5
  const renewal = renewalRate(finance.subs, p.start, p.end, settings.renewalGraceDays);

  // Revenue: last 6 IST months, ending with the period's MRR month.
  const months = Array.from({ length: 6 }, (_, i) => istMonth(p.mrrMonth.start, i - 5));
  const revenueSeries = months.map((m) => ({ month: m.key, revenue: Math.round(sumIn(finance.payments, m.start, m.end)) }));

  // Per distributor (the performance bars; the score itself comes from the scorecard, step 6).
  const byDistributor = distributors.map((d) => {
    const mine = merchants.filter((m) => key(m.parentId) === key(d._id));
    const mineIds = new Set(mine.map((m) => key(m._id)));
    const minePaying = paying.filter((m) => mineIds.has(key(m._id)));
    return {
      _id: d._id,
      name: d.profile?.companyName || d.name || d.email,
      status: d.status,
      active: isActiveDistributor(d),
      retailers: mine.length,
      payingRetailers: minePaying.length,
      activationRate: pct(minePaying.filter((m) => (activity.get(key(m._id)) || EMPTY_ACTIVITY).activated).length, minePaying.length),
      revenue: Math.round(sumIn(finance.payments.filter((pay) => mineIds.has(key(pay.merchantId))), p.start, p.end)),
      score: null,
    };
  });

  // Requires attention
  const horizon = new Date(now.getTime() + settings.upcomingRenewalDays * DAY);
  const upcomingRenewals = merchants.filter((m) => {
    const until = current.get(key(m._id))?.unlimitedScratches?.validUntil;
    return until && new Date(until) > now && new Date(until) <= horizon;
  }).length;
  const pendingApprovals = scope.isGlobal
    ? await ApprovalRequest.countDocuments({ status: { $in: ['submitted', 'under_review'] } })
    : await ApprovalRequest.countDocuments({ networkSuperDistributorId: scope.superDistributorId, status: { $in: ['submitted', 'under_review', 'changes_required'] } });

  // Support (P1 step 14): network tickets escalated to ScratchX and still open, and tickets
  // waiting with the Super Distributor.
  const openTicket = { status: { $nin: ['Resolved', 'Closed'] }, ...(scope.isGlobal ? {} : { networkSuperDistributorId: scope.superDistributorId, requesterId: { $ne: scope.superDistributorId } }) };
  const [openEscalations, ticketsWithNetwork] = await Promise.all([
    SupportTicket.countDocuments({ ...openTicket, escalatedAt: { $ne: null } }),
    SupportTicket.countDocuments({ ...openTicket, level: 'network' }),
  ]);

  // Retention: paying retailers that ran a campaign but had no customer activity lately (renewalService).
  const lastSeen = await lastCustomerActivity(activated.map((m) => m._id));
  const riskSince = new Date(now.getTime() - settings.atRiskInactiveDays * DAY);
  const atRisk = activated.filter((m) => {
    const seen = lastSeen.get(key(m._id));
    return !seen || seen < riskSince;
  }).length;

  // Open lead follow-ups past their due time, anywhere in the network (taskService).
  const overdueFollowUps = await Task.countDocuments({
    type: 'follow_up',
    status: 'open',
    dueAt: { $lt: now },
    ...(scope.isGlobal ? {} : { distributorId: { $in: distributors.map((d) => d._id) } }),
  });

  return {
    period: p.period,
    range: { start: p.start, end: p.end },
    mrr: {
      value: mrrNow.mrr,
      arr: mrrNow.mrr * 12,
      previous: mrrBefore.mrr,
      growth: growth(mrrNow.mrr, mrrBefore.mrr),
      month: p.mrrMonth.key,
      listPricedSubscriptions: mrrNow.listPricedSubscriptions,
    },
    distributors: { total: distributors.length, active: activeDistributors.length, activeRate: pct(activeDistributors.length, distributors.length), windowDays: settings.activeWindowDays },
    salesExecutives: { total: salesExecutives, distributors: distributors.length },
    payingRetailers: { total: paying.length, newInPeriod: newPaying.size, retailers: merchants.length },
    activation: { rate: pct(activated.length, paying.length), activated: activated.length, paying: paying.length },
    renewal,
    revenueSeries,
    byDistributor: byDistributor.sort((a, b) => b.revenue - a.revenue),
    attention: {
      awaitingFirstCampaign: paying.length - activated.length,
      upcomingRenewals,
      inactiveDistributors: distributors.filter((d) => d.status === 'active' && !isActiveDistributor(d)).length,
      pendingApprovals,
      overdueFollowUps,
      atRisk,
      openEscalations,
      ticketsWithNetwork,
    },
  };
}

/** The revenue page: totals, split, by distributor, top retailers, 6 months. */
export async function computeNetworkRevenue(scope, { period = 'this_month', now = new Date() } = {}) {
  const p = resolvePeriod(period, now);
  const { distributors, merchants } = await loadNetwork(scope);
  const finance = await loadRetailerFinance(merchants.map((m) => m._id));
  const classified = classifyPayments(finance);
  const inPeriod = classified.filter((pay) => paidAt(pay) >= p.start && paidAt(pay) < p.end);
  const inPrev = classified.filter((pay) => paidAt(pay) >= p.prevStart && paidAt(pay) < p.prevEnd);
  const total = (list) => Math.round(list.reduce((t, pay) => t + (pay.amount || 0), 0));
  const mrrNow = mrrForMonth(finance, p.mrrMonth);
  const mrrBefore = mrrForMonth(finance, p.prevMrrMonth);

  const merchantById = new Map(merchants.map((m) => [key(m._id), m]));
  const distributorName = new Map(distributors.map((d) => [key(d._id), d.profile?.companyName || d.name || d.email]));
  const byDistributor = new Map();
  const byRetailer = new Map();
  const bySalesExecutive = new Map(); // P1 step 14: the retailer's assigned Sales Executive
  for (const pay of inPeriod) {
    const owner = merchantById.get(key(pay.merchantId));
    const sid = owner?.assignedSalesExecutiveId ? key(owner.assignedSalesExecutiveId) : 'none';
    const se = bySalesExecutive.get(sid) || { _id: sid === 'none' ? null : sid, revenue: 0, new: 0, renewal: 0, addon: 0, payments: 0, retailers: new Set() };
    se.revenue += pay.amount || 0;
    se[pay.kind] += pay.amount || 0;
    se.payments += 1;
    se.retailers.add(key(pay.merchantId));
    bySalesExecutive.set(sid, se);
    const m = merchantById.get(key(pay.merchantId));
    const did = key(m?.parentId);
    const row = byDistributor.get(did) || { _id: did, name: distributorName.get(did) || '—', revenue: 0, new: 0, renewal: 0, addon: 0, payments: 0 };
    row.revenue += pay.amount || 0;
    row[pay.kind] += pay.amount || 0;
    row.payments += 1;
    byDistributor.set(did, row);
    const r = byRetailer.get(key(pay.merchantId)) || { _id: key(pay.merchantId), name: retailerName(m), city: m?.businessInfo?.city || null, distributor: distributorName.get(did) || '—', revenue: 0 };
    r.revenue += pay.amount || 0;
    byRetailer.set(key(pay.merchantId), r);
  }
  const round = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : v]));
  const months = Array.from({ length: 6 }, (_, i) => istMonth(p.mrrMonth.start, i - 5));
  const seNames = new Map(
    (await Account.find({ _id: { $in: [...bySalesExecutive.values()].map((r) => r._id).filter(Boolean) } }).select('name email').lean()).map((a) => [key(a._id), a.name || a.email])
  );

  return {
    period: p.period,
    range: { start: p.start, end: p.end },
    revenue: { total: total(inPeriod), previous: total(inPrev), growth: growth(total(inPeriod), total(inPrev)) },
    split: {
      new: total(inPeriod.filter((x) => x.kind === 'new')),
      renewal: total(inPeriod.filter((x) => x.kind === 'renewal')),
      addon: total(inPeriod.filter((x) => x.kind === 'addon')),
    },
    mrr: { value: mrrNow.mrr, arr: mrrNow.mrr * 12, previous: mrrBefore.mrr, growth: growth(mrrNow.mrr, mrrBefore.mrr), listPricedSubscriptions: mrrNow.listPricedSubscriptions },
    series: months.map((m) => ({
      month: m.key,
      revenue: Math.round(sumIn(classified, m.start, m.end)),
      mrr: mrrForMonth(finance, m).mrr,
    })),
    byDistributor: [...byDistributor.values()].map(round).sort((a, b) => b.revenue - a.revenue),
    topRetailers: [...byRetailer.values()].map(round).sort((a, b) => b.revenue - a.revenue).slice(0, 20),
    bySalesExecutive: [...bySalesExecutive.values()]
      .map(({ retailers, ...row }) => round({ ...row, name: row._id ? seNames.get(row._id) || '—' : 'No Sales Executive', retailers: retailers.size }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

// ─── Short cache ──────────────────────────────────────────────────────────────
// Dashboards are opened often and the numbers move slowly; 60 s per scope and period.
// Writes that move accounts or money in a network call invalidateNetworkMetrics().

const TTL_MS = 60 * 1000;
const cache = new Map();
const scopeKey = (scope) => (scope.isGlobal ? 'global' : key(scope.superDistributorId || scope.distributorIds?.[0] || 'none'));

export async function cachedNetworkMetrics(scope, kind, period, compute) {
  const k = `${scopeKey(scope)}:${kind}:${period}`;
  const hit = cache.get(k);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await compute();
  cache.set(k, { value, expires: Date.now() + TTL_MS });
  if (cache.size > 500) for (const [ck, v] of cache) if (v.expires <= Date.now()) cache.delete(ck);
  return value;
}

/** Drops cached numbers for a Super Distributor's network (and the global view). Pass nothing to drop all. */
export function invalidateNetworkMetrics(superDistributorId) {
  if (!superDistributorId) return cache.clear();
  for (const ck of cache.keys()) if (ck.startsWith(`${key(superDistributorId)}:`) || ck.startsWith('global:')) cache.delete(ck);
  return undefined;
}

// ─── One month's actuals (what targets and scorecards are measured against) ───

const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

/**
 * Actuals for one IST month, for the whole network and per distributor:
 * revenue (paid that month), newPayingRetailers (first non-trial subscription started),
 * renewal (D5 for the month), activationRate (D4 at the month's end, or now for the
 * current month; campaign activity is today's), leadConversionRate (leads created that
 * month that are Converted now), newDistributors and newTerritories (created that month).
 */
export async function monthActuals(scope, monthKey, { now = new Date() } = {}) {
  const month = istMonthFromKey(monthKey);
  const asOf = month.end < now ? new Date(month.end.getTime() - 1) : now;
  const settings = await networkSettings();
  const { distributors, merchants } = await loadNetwork(scope);
  const merchantIds = merchants.map((m) => m._id);
  const [finance, activity, leads, newTerritories] = await Promise.all([
    loadRetailerFinance(merchantIds),
    campaignActivity(merchantIds),
    Lead.find({ $and: [scope.filters.leads, { createdAt: { $gte: month.start, $lt: month.end } }] }).select('distributorId status').lean(),
    Territory.countDocuments({ $and: [scope.filters.territories, { createdAt: { $gte: month.start, $lt: month.end } }] }),
  ]);

  // Paying at `asOf`: a non-trial subscription running at that moment (history-safe version of D2).
  const payingAt = new Set(
    finance.subs.filter((s2) => subStart(s2) <= asOf && subEnd(s2) && subEnd(s2) > asOf).map((s2) => key(s2.ownerId))
  );
  const newPaying = newPayingIn(finance.subs, month.start, month.end);

  function actualsFor(filterMerchant, filterLead) {
    const ids = new Set(merchants.filter(filterMerchant).map((m) => key(m._id)));
    const payments = finance.payments.filter((p) => ids.has(key(p.merchantId)));
    const subs = finance.subs.filter((s2) => ids.has(key(s2.ownerId)));
    const paying = [...payingAt].filter((id) => ids.has(id));
    const activated = paying.filter((id) => (activity.get(id) || EMPTY_ACTIVITY).activated);
    const myLeads = leads.filter(filterLead);
    return {
      revenue: Math.round(sumIn(payments, month.start, month.end)),
      newPayingRetailers: [...newPaying].filter((id) => ids.has(id)).length,
      renewal: renewalRate(subs, month.start, month.end, settings.renewalGraceDays),
      activationRate: rate(activated.length, paying.length),
      payingRetailers: paying.length,
      leadConversionRate: rate(myLeads.filter((l) => WON_LEAD_STATUSES.includes(currentLeadStatus(l.status))).length, myLeads.length),
      leadsCreated: myLeads.length,
    };
  }

  const network = {
    ...actualsFor(() => true, () => true),
    newDistributors: distributors.filter((d) => d.createdAt >= month.start && d.createdAt < month.end).length,
    newTerritories,
  };
  const byDistributor = distributors.map((d) => ({
    _id: d._id,
    name: d.profile?.companyName || d.name || d.email,
    status: d.status,
    ...actualsFor((m) => key(m.parentId) === key(d._id), (l) => key(l.distributorId) === key(d._id)),
  }));
  return { month: monthKey, network, byDistributor };
}

/** The value an actuals row has for a target metric (rates as %, renewal as its rate). */
export function actualFor(row, metric) {
  switch (metric) {
    case 'revenue':
      return row.revenue;
    case 'newPayingRetailers':
      return row.newPayingRetailers;
    case 'newDistributors':
      return row.newDistributors ?? null;
    case 'newTerritories':
      return row.newTerritories ?? null;
    case 'renewalRate':
      return row.renewal?.rate ?? null;
    case 'activationRate':
      return row.activationRate;
    case 'leadConversionRate':
      return row.leadConversionRate;
    default:
      return null;
  }
}

/** 'YYYY-MM' of the IST month `offset` months from the one containing `date`. */
export const monthKeyOf = (date = new Date(), offset = 0) => istMonth(date, offset).key;

/** New paying retailers per IST month (first non-trial subscription started), last `months` months. */
export async function newPayingRetailersByMonth(scope, { months = 6, now = new Date() } = {}) {
  const { merchants } = await loadNetwork(scope);
  const { subs } = await loadRetailerFinance(merchants.map((m) => m._id));
  return Array.from({ length: months }, (_, i) => {
    const m = istMonth(now, i - (months - 1));
    return { month: m.key, count: newPayingIn(subs, m.start, m.end).size };
  });
}
