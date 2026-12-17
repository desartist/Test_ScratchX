// CSV exports of the Super Distributor's network: distributors, retailers, leads, revenue.
// Same scope and masking as the screens (contacts masked unless ScratchX authorized them).
// P1 step 14 adds earnings, payouts, renewals, campaigns, tasks and tickets.
import { toCsv, csvResponse } from '@/lib/csv';
import { fail, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkDistributors, listNetworkRetailers, listNetworkLeads, ALL_ROWS } from '@/lib/services/network/networkReadService';
import { computeNetworkRevenue, monthKeyOf } from '@/lib/services/network/metrics';
import { superDistributorScorecard } from '@/lib/services/network/scorecard';
import { DISTRIBUTOR_COMPONENTS } from '@/lib/network/scorecardConfig';
import { earningsCsv, myPayoutsCsv, renewalsCsv, campaignsCsv, tasksCsv, ticketsCsv } from '@/lib/services/network/networkReports';

const date = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

const REPORTS = {
  distributors: async (scope) =>
    toCsv(await listNetworkDistributors(scope), [
      { label: 'Distributor', value: (d) => d.companyName || d.name },
      { label: 'Contact', value: (d) => d.name },
      { label: 'Email', value: (d) => d.email },
      { label: 'Status', value: (d) => d.status },
      { label: 'Retailers', value: (d) => d.retailerCount },
      { label: 'Paying retailers', value: (d) => d.payingRetailerCount },
      { label: 'Sales Executives', value: (d) => d.salesExecutiveCount },
      { label: 'Open leads', value: (d) => d.openLeadCount },
      { label: 'Converted leads', value: (d) => d.convertedLeadCount },
      { label: 'Territories', value: (d) => d.territoryCount },
      { label: 'Joined', value: (d) => date(d.joinedAt) },
    ]),
  retailers: async (scope) =>
    toCsv((await listNetworkRetailers(scope, { limit: ALL_ROWS })).retailers, [
      { label: 'Retailer', value: (r) => r.businessName },
      { label: 'City', value: (r) => r.city },
      { label: 'Owner', value: (r) => r.ownerName },
      { label: 'Phone', value: (r) => r.phone },
      { label: 'Distributor', value: (r) => r.distributor?.name },
      { label: 'Sales Executive', value: (r) => r.salesExecutive?.name },
      { label: 'Plan', value: (r) => r.plan },
      { label: 'Subscription', value: (r) => r.subscriptionStatus },
      { label: 'Paying', value: (r) => (r.paying ? 'Yes' : 'No') },
      { label: 'Valid until', value: (r) => date(r.validUntil) },
      { label: 'Instant Win live', value: (r) => r.campaigns.instantWinActive },
      { label: 'Lucky Draws', value: (r) => r.campaigns.luckyDraws },
      { label: 'Status', value: (r) => r.status },
      { label: 'Joined', value: (r) => date(r.joinedAt) },
    ]),
  leads: async (scope) =>
    toCsv((await listNetworkLeads(scope, { limit: ALL_ROWS })).leads, [
      { label: 'Business', value: (l) => l.businessName },
      { label: 'Category', value: (l) => l.businessCategory },
      { label: 'City', value: (l) => l.city },
      { label: 'Contact', value: (l) => l.ownerName },
      { label: 'Phone', value: (l) => l.phone },
      { label: 'Status', value: (l) => l.status },
      { label: 'Distributor', value: (l) => l.distributor?.name },
      { label: 'Sales Executive', value: (l) => l.salesExecutive?.name },
      { label: 'Next follow-up', value: (l) => date(l.nextFollowUpDate) },
      { label: 'Created', value: (l) => date(l.createdAt) },
    ]),
  revenue: async (scope, period) => {
    const data = await computeNetworkRevenue(scope, { period });
    return toCsv(data.byDistributor, [
      { label: 'Distributor', value: (r) => r.name },
      { label: 'Revenue (INR)', value: (r) => r.revenue },
      { label: 'New subscriptions (INR)', value: (r) => r.new },
      { label: 'Renewals (INR)', value: (r) => r.renewal },
      { label: 'Add-ons (INR)', value: (r) => r.addon },
      { label: 'Payments', value: (r) => r.payments },
    ]);
  },
  // This month's distributor scorecards: score and each component's achievement.
  scorecard: async (scope) => {
    const card = await superDistributorScorecard(scope, monthKeyOf());
    const pctOf = (d, k) => d.components.find((c) => c.key === k)?.achievement;
    return toCsv(card.distributors, [
      { label: 'Distributor', value: (d) => d.name },
      { label: `Score (${card.month})`, value: (d) => (d.score === null ? 'Not scored' : d.score) },
      ...DISTRIBUTOR_COMPONENTS.map((c) => ({ label: `${c.label} %`, value: (d) => pctOf(d, c.key) ?? 'Not scored' })),
    ]);
  },
  // P1 step 14
  earnings: (scope) => earningsCsv(scope.superDistributorId),
  payouts: (scope) => myPayoutsCsv(scope.superDistributorId),
  renewals: (scope) => renewalsCsv(scope),
  campaigns: (scope) => campaignsCsv(scope),
  tasks: (scope) => tasksCsv({ $or: [{ superDistributorId: scope.superDistributorId }, { distributorId: { $in: scope.distributorIds || [] } }] }),
  tickets: (scope) => ticketsCsv(scope.superDistributorId),
};

export async function GET(request, { params }) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const { type } = await params;
    const build = REPORTS[type];
    if (!build) return fail(`Unknown report. Use one of: ${Object.keys(REPORTS).join(', ')}`, 404);
    const period = new URL(request.url).searchParams.get('period') || 'this_month';
    const csv = await build(scope, period);
    return csvResponse(csv, `network-${type}-${new Date().toISOString().slice(0, 10)}.csv`);
  } catch (err) {
    return errorResponse(err);
  }
}
