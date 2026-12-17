/**
 * CSV report builders added in P1 step 14 (docs/super-distributor.md). Each returns CSV text and
 * uses the same scope and masking as the screens:
 *   Super Distributor: earnings, payouts, renewals, campaigns, tasks, tickets
 *   Distributor: earnings, tasks
 *   Super_Admin: commissions, payouts
 */
import mongoose from 'mongoose';
import Commission from '@/models/commissionModel';
import DistributorPayout from '@/models/distributorPayoutModel';
import Task from '@/models/taskModel';
import SupportTicket from '@/models/supportTicketModel';
import Account from '@/models/accountModel';
import { toCsv } from '@/lib/csv';
import { earningLines, STATEMENT_COLUMNS } from './earningsService';
import { listNetworkRetailers, ALL_ROWS } from './networkReadService';
import { listNetworkCampaigns, CAMPAIGN_TABS } from './campaignMonitor';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const date = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const company = (a) => a?.profile?.companyName || a?.name || a?.email || '';
const MAX = 5000;

async function namesFor(ids) {
  const people = await Account.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(String))] } }).select('name email role profile.companyName profile.storeName').lean();
  return new Map(people.map((a) => [String(a._id), a]));
}

/** An earner's commission lines, newest month first (every month). */
export async function earningsCsv(earnerId) {
  const months = (await Commission.distinct('period', { distributorId: oid(earnerId) })).filter(Boolean).sort().reverse().slice(0, 24);
  const rows = [];
  for (const m of months) for (const l of await earningLines(earnerId, m)) rows.push({ ...l, month: m });
  return toCsv(rows, [{ label: 'Month', value: (l) => l.month }, ...STATEMENT_COLUMNS]);
}

const PAYOUT_COLUMNS = (withEarner) => [
  { label: 'Payout', value: (p) => p.payoutId },
  ...(withEarner ? [{ label: 'Earner', value: (p) => p.earnerName }, { label: 'Role', value: (p) => p.earnerRole }] : []),
  { label: 'Status', value: (p) => p.status },
  { label: 'Commission (INR)', value: (p) => p.totalCommissions },
  { label: 'Adjustments (INR)', value: (p) => p.adjustments },
  { label: 'Reversals (INR)', value: (p) => p.reversals },
  { label: 'Paid (INR)', value: (p) => p.payoutAmount },
  { label: 'Lines', value: (p) => p.commissionCount },
  { label: 'Method', value: (p) => p.paymentMethod || '' },
  // Earners see the last 4 digits only; ScratchX sees the account it was paid to.
  { label: 'Paid to', value: (p) => (withEarner ? p.bankDetails?.accountNumber || p.bankDetails?.upiId || '' : p.bankDetails?.accountNumber ? `••••${String(p.bankDetails.accountNumber).slice(-4)}` : p.bankDetails?.upiId || '') },
  { label: 'Reference (UTR)', value: (p) => p.utrNumber || '' },
  { label: 'Created', value: (p) => date(p.createdAt) },
  { label: 'Completed', value: (p) => date(p.completedAt) },
];

/** One earner's payouts (not drafts). */
export async function myPayoutsCsv(earnerId) {
  const payouts = await DistributorPayout.find({ earnerId: oid(earnerId), status: { $ne: 'draft' } }).sort({ createdAt: -1 }).limit(MAX).lean();
  return toCsv(payouts, PAYOUT_COLUMNS(false));
}

/** Super_Admin: every payout. */
export async function allPayoutsCsv() {
  const payouts = await DistributorPayout.find({}).sort({ createdAt: -1 }).limit(MAX).lean();
  return toCsv(payouts, PAYOUT_COLUMNS(true));
}

/** Super_Admin: every commission line. */
export async function allCommissionsCsv() {
  const lines = await Commission.find({}).sort({ createdAt: -1 }).limit(MAX * 4).lean();
  const people = await namesFor(lines.flatMap((l) => [l.distributorId, l.merchantId, l.sourceDistributorId]));
  return toCsv(lines, [
    { label: 'Date', value: (l) => date(l.createdAt) },
    { label: 'Month', value: (l) => l.period || '' },
    { label: 'Earner', value: (l) => company(people.get(String(l.distributorId))) },
    { label: 'Earner role', value: (l) => l.earnerRole || 'Distributor' },
    { label: 'Type', value: (l) => l.kind || 'direct' },
    { label: 'Basis', value: (l) => l.basis || '' },
    { label: 'Retailer', value: (l) => company(people.get(String(l.merchantId))) },
    { label: 'From distributor', value: (l) => (l.sourceDistributorId ? company(people.get(String(l.sourceDistributorId))) : '') },
    { label: 'Before GST (INR)', value: (l) => l.salesAmount ?? '' },
    { label: 'Rate (%)', value: (l) => l.commissionRate ?? '' },
    { label: 'Earning (INR)', value: (l) => l.totalEarning },
    { label: 'Status', value: (l) => l.status },
    { label: 'Payout', value: (l) => (l.payoutId ? String(l.payoutId) : '') },
  ]);
}

/** Renewals due (7/15/30 days) and expired plans in the network; contacts as the screens show them. */
export async function renewalsCsv(scope) {
  const [due, ended] = await Promise.all([listNetworkRetailers(scope, { tab: 'renewals', limit: ALL_ROWS }), listNetworkRetailers(scope, { tab: 'expired', limit: ALL_ROWS })]);
  const GROUP = { due_7: 'Within 7 days', due_15: '8–15 days', due_30: '16–30 days', grace: 'Ended, in grace', lapsed: 'Lapsed' };
  return toCsv([...due.retailers, ...ended.retailers], [
    { label: 'Retailer', value: (r) => r.businessName },
    { label: 'City', value: (r) => r.city || '' },
    { label: 'Owner', value: (r) => r.ownerName || '' },
    { label: 'Phone', value: (r) => r.phone || '' },
    { label: 'Distributor', value: (r) => r.distributor?.name || '' },
    { label: 'Sales Executive', value: (r) => r.salesExecutive?.name || '' },
    { label: 'Plan', value: (r) => r.plan || '' },
    { label: 'Valid until', value: (r) => date(r.validUntil) },
    { label: 'Days left', value: (r) => r.renewal?.daysLeft ?? '' },
    { label: 'Group', value: (r) => GROUP[r.renewal?.group] || '' },
  ]);
}

/** Every campaign in the network (all tabs), counts only. */
export async function campaignsCsv(scope) {
  const rows = [];
  for (const tab of CAMPAIGN_TABS) {
    const first = await listNetworkCampaigns(scope, { tab, limit: 100, page: 1 });
    rows.push(...first.campaigns);
    for (let p = 2; p <= Math.min(50, Math.ceil(first.total / 100)); p += 1) rows.push(...(await listNetworkCampaigns(scope, { tab, limit: 100, page: p })).campaigns);
  }
  return toCsv(rows, [
    { label: 'Campaign', value: (c) => c.name },
    { label: 'Type', value: (c) => (c.kind === 'lucky_draw' ? 'Lucky Draw' : 'Instant Win') },
    { label: 'Status', value: (c) => c.tab },
    { label: 'Retailer', value: (c) => c.retailer?.name || '' },
    { label: 'Distributor', value: (c) => c.distributor?.name || '' },
    { label: 'Starts', value: (c) => date(c.startDate) },
    { label: 'Ends', value: (c) => date(c.endDate) },
    { label: 'Draw date', value: (c) => date(c.drawDate) },
    { label: 'Scans / entries', value: (c) => (c.kind === 'lucky_draw' ? c.entries : c.scans) },
    { label: 'Scratches used of allocated', value: (c) => (c.kind === 'lucky_draw' ? '' : `${c.used}/${c.allocated}`) },
    { label: 'Entry target', value: (c) => c.entryTarget ?? '' },
    { label: 'Winners', value: (c) => c.winners ?? '' },
    { label: 'Redeemed', value: (c) => c.redeemed ?? '' },
  ]);
}

/** Tasks for a filter (a network, or a distributor's team). */
export async function tasksCsv(filter) {
  const tasks = await Task.find(filter).sort({ dueAt: -1 }).limit(MAX).lean();
  const people = await namesFor(tasks.flatMap((t) => [t.assignedTo, t.assignedBy, t.distributorId]));
  return toCsv(tasks, [
    { label: 'Task', value: (t) => t.title },
    { label: 'Type', value: (t) => t.type },
    { label: 'Assigned to', value: (t) => company(people.get(String(t.assignedTo))) },
    { label: 'Role', value: (t) => t.assignedToRole },
    { label: 'From', value: (t) => (t.assignedBy ? company(people.get(String(t.assignedBy))) : 'ScratchX') },
    { label: 'Distributor', value: (t) => company(people.get(String(t.distributorId))) },
    { label: 'Due', value: (t) => date(t.dueAt) },
    { label: 'Status', value: (t) => t.status },
    { label: 'Completed', value: (t) => date(t.completedAt) },
    { label: 'On time', value: (t) => (t.onTime === true ? 'yes' : t.onTime === false ? 'no' : '') },
    { label: 'Outcome', value: (t) => t.outcome || '' },
  ]);
}

/** A Super Distributor's network tickets (not their own). */
export async function ticketsCsv(superDistributorId) {
  const sd = oid(superDistributorId);
  const tickets = await SupportTicket.find({ networkSuperDistributorId: sd, requesterId: { $ne: sd } }).select('-replies -history').sort({ createdAt: -1 }).limit(MAX).lean();
  const people = await namesFor(tickets.map((t) => t.requesterId));
  return toCsv(tickets, [
    { label: 'Subject', value: (t) => t.subject },
    { label: 'Raised by', value: (t) => company(people.get(String(t.requesterId))) },
    { label: 'Role', value: (t) => t.requesterRole },
    { label: 'Category', value: (t) => t.category },
    { label: 'Priority', value: (t) => t.priority },
    { label: 'Status', value: (t) => t.status },
    { label: 'With', value: (t) => (t.level === 'network' ? 'Super Distributor' : 'ScratchX') },
    { label: 'Escalated', value: (t) => (t.escalatedAt ? `${date(t.escalatedAt)} (${t.escalationType})` : '') },
    { label: 'Raised', value: (t) => date(t.createdAt) },
    { label: 'Resolved', value: (t) => date(t.resolvedAt) },
    { label: 'Resolved by', value: (t) => t.resolvedByRole || '' },
  ]);
}
