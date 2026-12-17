/**
 * Earnings reads (docs/super-distributor.md, P1 step 7): what a Distributor or Super
 * Distributor has earned, by month and status, from the commission ledger. Read-only.
 *
 *  summary   accruing this month (pending, this IST month) · pending (all, awaiting ScratchX's
 *            approval) · approved (awaiting payout) · paid
 *  lines     one month's lines: retailer, the distributor it came from, kind, basis, amount
 *            before GST, rate, earning, status (reversals and adjustments included, signed)
 *  statement the same month as rows, for CSV and the printable statement
 */
import mongoose from 'mongoose';
import Commission from '@/models/commissionModel';
import Account from '@/models/accountModel';
import { periodOf, round2 } from './commissionLedger';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const shop = (a) => a?.profile?.storeName || a?.businessInfo?.businessName || a?.name || a?.email || '—';
const company = (a) => a?.profile?.companyName || a?.name || a?.email || '—';
export const KIND_LABELS = { direct: 'Commission', override: 'Override', reversal: 'Reversal (refund)', adjustment: 'Adjustment' };
export const BASIS_LABELS = { payment: 'Plan payment', licence_list_price: 'Licence (list price)' };

export async function earningsSummary(earnerId, { now = new Date() } = {}) {
  const thisMonth = periodOf(now);
  const rows = await Commission.aggregate([
    { $match: { distributorId: oid(earnerId) } },
    {
      $group: {
        _id: '$status',
        total: { $sum: '$totalEarning' },
        thisMonth: { $sum: { $cond: [{ $eq: ['$period', thisMonth] }, '$totalEarning', 0] } },
      },
    },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r]));
  return {
    month: thisMonth,
    accruingThisMonth: round2(by.pending?.thisMonth || 0),
    pending: round2(by.pending?.total || 0),
    approved: round2(by.approved?.total || 0),
    paid: round2(by.paid?.total || 0),
    total: round2(rows.reduce((t, r) => t + r.total, 0)),
  };
}

/** Months (newest first) that have lines, for the month picker. */
export async function earningMonths(earnerId) {
  const months = await Commission.distinct('period', { distributorId: oid(earnerId) });
  return months.filter(Boolean).sort().reverse();
}

export async function earningLines(earnerId, month) {
  const lines = await Commission.find({ distributorId: oid(earnerId), period: month }).sort({ createdAt: 1 }).lean();
  const people = await Account.find({ _id: { $in: [...new Set(lines.flatMap((l) => [l.merchantId, l.sourceDistributorId]).filter(Boolean).map(String))] } })
    .select('name email profile.storeName profile.companyName businessInfo.businessName')
    .lean();
  const by = new Map(people.map((p) => [String(p._id), p]));
  return lines.map((l) => ({
    _id: l._id,
    date: l.createdAt,
    kind: l.kind || 'direct',
    kindLabel: KIND_LABELS[l.kind || 'direct'],
    basis: l.basis || (l.paymentId ? 'payment' : null),
    basisLabel: BASIS_LABELS[l.basis || (l.paymentId ? 'payment' : '')] || '—',
    retailer: shop(by.get(String(l.merchantId))),
    fromDistributor: l.sourceDistributorId ? company(by.get(String(l.sourceDistributorId))) : null,
    planType: l.planType || null,
    base: l.salesAmount || 0,
    rate: l.commissionRate ?? null,
    amount: round2(l.totalEarning || 0),
    status: l.status,
    adjusts: l.adjustsCommissionId || null,
    notes: l.notes || null,
    disputable: ['direct', 'override'].includes(l.kind || 'direct'),
  }));
}

/** One month's statement: header totals + lines. */
export async function statement(earner, month) {
  const lines = await earningLines(earner._id, month);
  const sum = (f) => round2(lines.filter(f).reduce((t, l) => t + l.amount, 0));
  return {
    month,
    earner: { name: company(earner), email: earner.email, role: earner.role },
    totals: {
      earned: sum((l) => ['direct', 'override'].includes(l.kind)),
      corrections: sum((l) => ['reversal', 'adjustment'].includes(l.kind)),
      net: sum(() => true),
      pending: sum((l) => l.status === 'pending'),
      approved: sum((l) => l.status === 'approved'),
      paid: sum((l) => l.status === 'paid'),
    },
    lines,
  };
}

export const STATEMENT_COLUMNS = [
  { label: 'Date', value: (l) => new Date(l.date).toISOString().slice(0, 10) },
  { label: 'Type', value: (l) => l.kindLabel },
  { label: 'Basis', value: (l) => l.basisLabel },
  { label: 'Retailer', value: (l) => l.retailer },
  { label: 'From distributor', value: (l) => l.fromDistributor || '' },
  { label: 'Plan', value: (l) => l.planType || '' },
  { label: 'Amount before GST (INR)', value: (l) => l.base },
  { label: 'Rate (%)', value: (l) => (l.rate ?? '') },
  { label: 'Earning (INR)', value: (l) => l.amount },
  { label: 'Status', value: (l) => l.status },
  { label: 'Note', value: (l) => l.notes || '' },
];

/**
 * A Super Distributor's distributors' own earnings for a month (direct lines and their
 * corrections), when ScratchX allows it (network setting sdCanSeeSubordinateEarnings).
 */
export async function subordinateEarnings(scope, month) {
  const ids = scope.distributorIds || [];
  if (!ids.length) return [];
  const [rows, distributors] = await Promise.all([
    Commission.aggregate([
      { $match: { distributorId: { $in: ids.map(oid) }, period: month } },
      { $group: { _id: { d: '$distributorId', s: '$status' }, total: { $sum: '$totalEarning' } } },
    ]),
    Account.find({ _id: { $in: ids } }).select('name email profile.companyName').lean(),
  ]);
  return distributors
    .map((d) => {
      const mine = rows.filter((r) => String(r._id.d) === String(d._id));
      const of = (s) => round2(mine.filter((r) => r._id.s === s).reduce((t, r) => t + r.total, 0));
      return { _id: d._id, name: company(d), pending: of('pending'), approved: of('approved'), paid: of('paid'), total: round2(mine.reduce((t, r) => t + r.total, 0)) };
    })
    .sort((a, b) => b.total - a.total);
}
