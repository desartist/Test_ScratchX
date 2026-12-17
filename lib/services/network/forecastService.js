/**
 * The Super Distributor's revenue forecast and outstanding payments (docs/super-distributor.md,
 * P1 step 14). Simple and explained on the page:
 *
 *  Forecast (next 30 days) =
 *    Σ open leads: estimatedValue (else the CORE list price before GST) × the stage's chance (settings)
 *  + Σ paying retailers whose plan ends in the next 30 days: what they last paid (else the list
 *    price) × the network's renewal rate last month (else the default renewal target).
 *
 *  Outstanding payments (only when ScratchX authorized the Super Distributor): retailer plan
 *  payments still "created" or "pending" 24 hours or more after checkout. Many are abandoned
 *  checkouts, not money owed; the page says so.
 */
import Lead from '@/models/leadModel';
import Payment from '@/models/paymentModel';
import Account from '@/models/accountModel';
import { AuthorizationError } from '@/lib/errors';
import { currentLeadStatus, OPEN_LEAD_STATUSES } from '@/lib/leadStages';
import { planListPrice } from '@/lib/network/planPrices';
import { networkSettings, monthActuals, monthKeyOf } from './metrics';
import { currentSubscriptions, isPaying, retailerName } from './retailerStatus';

const DAY = 24 * 60 * 60 * 1000;
const key = (id) => String(id);
const round = (n) => Math.round(n);
export const STAGE_SETTING = {
  'New Lead': 'forecastNewLead',
  Contacted: 'forecastContacted',
  'Meeting Scheduled': 'forecastMeetingScheduled',
  'Demo Completed': 'forecastDemoCompleted',
  'Proposal Shared': 'forecastProposalShared',
  Negotiation: 'forecastNegotiation',
};

export async function revenueForecast(scope, { now = new Date() } = {}) {
  const settings = await networkSettings();
  const horizon = new Date(now.getTime() + 30 * DAY);

  // Pipeline
  const leads = await Lead.find(scope.filters.leads).select('status estimatedValue').lean();
  const byStage = Object.fromEntries(Object.keys(STAGE_SETTING).map((s) => [s, { leads: 0, value: 0, chance: settings[STAGE_SETTING[s]], expected: 0 }]));
  for (const l of leads) {
    const stage = currentLeadStatus(l.status);
    if (!OPEN_LEAD_STATUSES.includes(stage) || !byStage[stage]) continue;
    const value = l.estimatedValue > 0 ? l.estimatedValue : planListPrice('CORE');
    byStage[stage].leads += 1;
    byStage[stage].value += value;
    byStage[stage].expected += (value * byStage[stage].chance) / 100;
  }
  const pipeline = Object.values(byStage).reduce((t, s) => t + s.expected, 0);

  // Renewals due
  const merchants = await Account.find(scope.filters.merchants).select('_id').lean();
  const subs = await currentSubscriptions(merchants.map((m) => m._id));
  const due = [...subs.values()].filter((s) => isPaying(s, now) && new Date(s.unlimitedScratches.validUntil) <= horizon);
  const lastPaid = new Map(
    (
      await Payment.aggregate([
        { $match: { merchantId: { $in: due.map((s) => s.ownerId) }, status: 'success', subscriptionId: { $ne: null } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$merchantId', amount: { $first: '$amount' } } },
      ])
    ).map((r) => [key(r._id), r.amount])
  );
  const lastMonth = await monthActuals(scope, monthKeyOf(now, -1), { now });
  const rate = lastMonth.network?.renewal?.rate ?? settings.defaultRenewalTarget;
  const renewalBase = due.reduce((t, s) => t + (lastPaid.get(key(s.ownerId)) || planListPrice(s.planType)), 0);
  const renewals = (renewalBase * rate) / 100;

  return {
    horizonDays: 30,
    total: round(pipeline + renewals),
    pipeline: {
      expected: round(pipeline),
      byStage: Object.entries(byStage).map(([stage, s]) => ({ stage, leads: s.leads, value: round(s.value), chance: s.chance, expected: round(s.expected) })),
    },
    renewals: { due: due.length, value: round(renewalBase), rate, rateSource: lastMonth.network?.renewal?.rate != null ? 'last_month' : 'default_target', expected: round(renewals) },
  };
}

export async function outstandingPayments(scope, { now = new Date() } = {}) {
  if (!scope.outstandingPaymentsVisible) throw new AuthorizationError('ScratchX hasn’t authorized outstanding payments for this network.');
  const merchants = await Account.find(scope.filters.merchants).select('_id parentId name email profile.storeName businessInfo.businessName').lean();
  const byId = new Map(merchants.map((m) => [key(m._id), m]));
  const payments = await Payment.find({
    merchantId: { $in: merchants.map((m) => m._id) },
    status: { $in: ['created', 'pending'] },
    createdAt: { $lte: new Date(now.getTime() - DAY) },
  })
    .select('merchantId amount totalAmount status createdAt metadata.planType planName')
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  const distributors = new Map(
    (await Account.find({ _id: { $in: [...new Set(merchants.map((m) => key(m.parentId)))].filter((x) => x !== 'undefined') } }).select('name email profile.companyName').lean()).map((d) => [
      key(d._id),
      d.profile?.companyName || d.name || d.email,
    ])
  );
  const rows = payments.map((p) => {
    const m = byId.get(key(p.merchantId));
    return {
      _id: p._id,
      retailer: retailerName(m),
      distributor: distributors.get(key(m?.parentId)) || '—',
      plan: p.metadata?.planType || p.planName || null,
      amount: p.totalAmount ?? p.amount,
      status: p.status,
      startedAt: p.createdAt,
      daysAgo: Math.floor((now - new Date(p.createdAt)) / DAY),
    };
  });
  return { count: rows.length, total: round(rows.reduce((t, r) => t + (r.amount || 0), 0)), rows };
}

