// The repo's .babelrc uses Babel's classic JSX runtime, so a JSX file that does not
// `import React` throws "React is not defined" only when it renders (step 1 shipped
// /sd-overview with exactly that bug). This server-renders every Super Distributor and
// network admin page, with data, plus the shared form pieces, once each.
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'x1' }),
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('next/link', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
  };
});
let mockAccount = { _id: 'sd1', role: 'Super_Distributor', name: 'Ravi' };
jest.mock('@/components/auth/AuthContext', () => ({ useAuthContext: () => ({ account: mockAccount }) }));
// Jest has no CSS transform in this repo: every class name just echoes its key.
const cssEcho = () => new Proxy({}, { get: (_target, key) => String(key) });
jest.mock('@/components/network/adminNetwork.module.css', () => cssEcho());
jest.mock('@/components/network/ReasonField.module.css', () => cssEcho());
jest.mock('@/app/(dashboard)/sd-overview/sdOverview.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/EmptyState.module.css', () => cssEcho());
jest.mock('@/components/dashboard/shared/StatCard.module.css', () => cssEcho());
jest.mock('@/components/ui/Skeleton.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/charts/LineAreaChart.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/charts/HBarList.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/charts/BarChart.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/charts/MultiLineChart.module.css', () => cssEcho());
jest.mock('@/components/dashboard/smart/charts/DonutChart.module.css', () => cssEcho());

const React = require('react');
const { renderToString } = require('react-dom/server');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');

const sd = {
  _id: 'x1',
  name: 'Ravi',
  email: 'ravi@example.test',
  status: 'active',
  profile: { companyName: 'South Partners', appointmentStart: '2026-04-01', overrideCommissionRate: 2 },
};
const region = { _id: 'x1', name: 'South India', code: 'SOUTH-1', states: ['Kerala'], districts: [{ state: 'Goa', name: 'North Goa' }], superDistributorId: 'x1', status: 'active' };
const distributor = { _id: 'd1', name: 'Anil', email: 'a@example.test', status: 'active', profile: { companyName: 'Blr Dist' }, retailerCount: 4, salesExecutiveCount: 1 };
const territory = { _id: 't1', name: 'Kochi', cities: [{ state: 'Kerala', name: 'Kochi' }], pincodes: ['682001'], distributorId: 'd1', distributor, status: 'active' };

function withData() {
  const client = new QueryClient();
  client.setQueryData(['admin-network', 'super-distributors', '', ''], [{ ...sd, region, distributorCount: 1, retailerCount: 4 }]);
  client.setQueryData(['admin-network', 'super-distributor', 'x1'], {
    superDistributor: sd,
    region,
    territories: [territory],
    distributors: [distributor],
    availableDistributors: [],
  });
  client.setQueryData(['admin-network', 'regions'], [{ ...region, superDistributor: sd, territoryCount: 1 }]);
  client.setQueryData(['admin-network', 'region', 'x1'], { region, superDistributor: sd, territories: [territory], distributorOptions: [distributor] });

  // Super Distributor screens (hooks/queries/useSdNetworkQuery.js keys: path, viewed SD, filters).
  const netDistributor = { _id: 'd1', name: 'Anil', companyName: 'Blr Dist', email: 'a@example.test', status: 'active', retailerCount: 4, payingRetailerCount: 3, salesExecutiveCount: 1, openLeadCount: 2, territoryCount: 1 };
  const executive = { _id: 'e1', name: 'Kiran', email: 'k@example.test', status: 'active', distributor: { _id: 'd1', name: 'Blr Dist' }, retailerCount: 2, leadCount: 5, demoCount: 2, convertedCount: 1, conversionRate: 20 };
  const retailer = { _id: 'm1', businessName: 'Kochi Mart', ownerName: 'Ra****', phone: '******1234', city: 'Kochi', status: 'active', distributor: { _id: 'd1', name: 'Blr Dist' }, salesExecutive: null, plan: 'CORE', subscriptionStatus: 'active', paying: true, validUntil: '2027-01-01', campaigns: { instantWinActive: 1, instantWinLive: 1, luckyDraws: 0 }, joinedAt: '2026-01-01' };
  client.setQueryData(['sd-network', 'network/distributors', '', {}], [netDistributor]);
  client.setQueryData(['sd-network', 'network/sales-executives', '', {}], [executive]);
  client.setQueryData(['sd-network', 'territories', '', {}], [{ ...territory, distributor: { _id: 'd1', name: 'Blr Dist' } }]);
  client.setQueryData(['sd-network', 'region', '', {}], { region, appointment: { start: '2026-04-01', end: '2027-03-31' } });
  client.setQueryData(['sd-network', 'network/distributors/x1', '', {}], {
    distributor: netDistributor,
    territories: [territory],
    salesExecutives: [executive],
    leadPipeline: [{ status: 'New Lead', count: 2 }],
    recentRetailers: [retailer],
  });
  client.setQueryData(['sd-network', 'network/retailers', '', { tab: 'all', distributorId: '', salesExecutiveId: '', q: '', page: 1, limit: 25 }], {
    counts: { all: 1, awaiting_first_campaign: 0, renewals: 0 },
    total: 1,
    page: 1,
    limit: 25,
    retailers: [retailer],
  });
  client.setQueryData(['sd-network', 'network/sales-executives', '', { distributorId: '' }], [executive]);

  // Approvals (hooks/queries/useApprovalsQuery.js).
  const approval = {
    _id: 'r1', requestNumber: 'APR-2K26-123456', type: 'TERMINATE_DISTRIBUTOR', typeLabel: 'Terminate a distributor', status: 'submitted',
    requesterId: 'd1', requesterRole: 'Distributor', requesterName: 'Anil', reviewerId: 'sd1', subjectLabel: 'Blr Dist',
    payload: { distributorId: 'd1', transferRetailersTo: 'd2' }, snapshot: { status: 'active', takeoverDistributor: 'Mysuru Dist' },
    reason: 'Stopped trading', documents: [{ url: 'https://files.example/a.pdf', name: 'Notice.pdf' }],
    history: [{ action: 'create', byName: 'Anil', at: '2026-12-01' }, { action: 'submit', byName: 'Anil', at: '2026-12-01' }],
    executionError: 'Boom', createdAt: '2026-12-01', updatedAt: '2026-12-02',
  };
  const page = { total: 1, page: 1, limit: 25, requests: [approval] };
  client.setQueryData(['approvals', 'types'], { TERMINATE_DISTRIBUTOR: { label: 'Terminate a distributor', requesterRoles: ['Super_Distributor'] }, APPOINT_DISTRIBUTOR: { label: 'Appoint a distributor', requesterRoles: ['Super_Distributor'] } });
  client.setQueryData(['approvals', 'counts'], { review: 1, changesRequired: 0, total: 1, pending: 1, failed: 0 });
  client.setQueryData(['approvals', 'list', { box: 'mine', page: 1 }], page);
  client.setQueryData(['approvals', 'list', { box: 'inbox', status: 'pending', type: '', q: '', page: 1 }], page);
  client.setQueryData(['approvals', 'item', 'r1'], approval);

  // Dashboard, revenue and the admin overview (lib/services/network/metrics.js shapes).
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const dashboard = {
    period: 'this_month',
    mrr: { value: 840000, arr: 10080000, previous: 747000, growth: 12.4, month: '2026-12', listPricedSubscriptions: 3 },
    distributors: { total: 15, active: 12, activeRate: 80, windowDays: 30 },
    salesExecutives: { total: 48, distributors: 15 },
    payingRetailers: { total: 420, newInPeriod: 42, retailers: 500 },
    activation: { rate: 76, activated: 319, paying: 420 },
    renewal: { due: 100, renewed: 89, rate: 89 },
    revenueSeries: months.map((month, i) => ({ month, revenue: 100000 * (i + 1) })),
    byDistributor: [{ _id: 'd1', name: 'Blr Dist', revenue: 50000, score: null }],
    attention: { awaitingFirstCampaign: 7, upcomingRenewals: 4, inactiveDistributors: 3, pendingApprovals: 2 },
  };
  client.setQueryData(['sd-network', 'dashboard', '', { period: 'this_month' }], dashboard);
  client.setQueryData(['sd-network', 'revenue', '', { period: 'this_month' }], {
    period: 'this_month',
    revenue: { total: 120000, previous: 100000, growth: 20 },
    split: { new: 80000, renewal: 30000, addon: 10000 },
    mrr: { value: 840000, arr: 10080000, growth: 12.4, listPricedSubscriptions: 0 },
    series: months.map((month) => ({ month, revenue: 1000, mrr: 500 })),
    byDistributor: [{ _id: 'd1', name: 'Blr Dist', revenue: 120000, new: 80000, renewal: 30000, addon: 10000, payments: 9 }],
    topRetailers: [{ _id: 'm1', name: 'Kochi Mart', city: 'Kochi', distributor: 'Blr Dist', revenue: 24000 }],
  });
  // Scorecard, targets and settings.
  const { monthKey } = require('@/components/network/SdShared');
  const { SD_COMPONENTS, DISTRIBUTOR_COMPONENTS, NETWORK_SETTING_DEFAULTS, TARGET_METRICS, metricsFor } = require('@/lib/network/scorecardConfig');
  const month = monthKey();
  const comp = (c, i) => ({ ...c, weight: 10, effectiveWeight: 12.5, scored: i % 2 === 0, achievement: i % 2 === 0 ? 80 : null, points: i % 2 === 0 ? 10 : null, actual: 5, target: 10, notScoredReason: i % 2 ? 'No target set' : null });
  client.setQueryData(['sd-network', 'scorecard', '', { month }], {
    month,
    score: 72.5,
    renormalised: true,
    components: SD_COMPONENTS.map(comp),
    trend: [-5, -4, -3, -2, -1, 0].map((o) => ({ month: monthKey(new Date(), o), score: o === -3 ? null : 60 + o, source: o === 0 ? 'live' : 'snapshot' })),
    distributors: [{ _id: 'd1', name: 'Blr Dist', score: 91, components: DISTRIBUTOR_COMPONENTS.map(comp) }],
  });
  client.setQueryData(['sd-network', 'targets', '', { month }], {
    period: month,
    editable: true,
    multiplier: 2,
    averageOver: ['a', 'b', 'c'],
    metrics: metricsFor('Distributor').map((k) => ({ key: k, ...TARGET_METRICS[k] })),
    ownMetrics: metricsFor('Super_Distributor').map((k) => ({ key: k, ...TARGET_METRICS[k] })),
    own: { revenue: 90000 },
    distributors: [{ _id: 'd1', name: 'Blr Dist', status: 'active', targets: { revenue: 50000 }, limits: { revenue: { average: 30000, cap: 60000 } } }],
  });
  client.setQueryData(['admin-network', 'scorecard-settings'], { settings: NETWORK_SETTING_DEFAULTS, sdComponents: SD_COMPONENTS, distributorComponents: DISTRIBUTOR_COMPONENTS });
  client.setQueryData(['admin-network', 'targets', 'x1', month], { month, targets: { revenue: 90000 }, metrics: metricsFor('Super_Distributor').map((k) => ({ key: k, ...TARGET_METRICS[k] })) });
  // Network leads and funnel (P1 step 1).
  client.setQueryData(['sd-network', 'leads/funnel', '', {}], {
    total: 6,
    lost: 1,
    stages: [{ stage: 'New Lead', at: 1, reached: 5, ofAll: 100 }, { stage: 'Meeting Scheduled', at: 2, reached: 2, ofAll: 40 }],
    newPayingByMonth: [{ month: '2026-12', count: 3 }],
  });
  client.setQueryData(['sd-network', 'network/leads', '', { status: '', distributorId: '', q: '', page: 1, limit: 25 }], {
    total: 1,
    page: 1,
    limit: 25,
    pipeline: [],
    leads: [{ _id: 'l1', businessName: 'Lead Shop', ownerName: 'Ra****', phone: '******0001', status: 'Meeting Scheduled', distributor: { _id: 'd1', name: 'Blr Dist' }, createdAt: '2026-12-01' }],
  });
  // Feedback (P1 step 13).
  client.setQueryData(['my-feedback'], { items: [{ _id: 'fb1', type: 'feature_request', category: 'lucky_draw', title: 'Bulk QR print please', body: 'All stores at once', status: 'planned', reply: 'January', createdAt: '2026-12-10' }] });
  // Compliance (P1 step 11).
  client.setQueryData(['sd-compliance', 'open', ''], {
    total: 1, page: 1, limit: 50, open: { low: 1, medium: 0, high: 0 },
    score: { month: '2026-12', score: 98, openFlags: { low: 1, medium: 0, high: 0 }, policyRejections: 0, documentsRejected: 0, deductions: 2 },
    flags: [{ _id: 'f1', title: 'Lead in another distributor territory', type: 'out_of_territory', severity: 'low', status: 'open', details: null, createdAt: '2026-12-10', account: { _id: 'd1', name: 'Asha', role: 'Distributor' }, raisedByName: 'ScratchX (automatic)' }],
  });
  // Territory map (P1 step 10).
  client.setQueryData(['sd-territory-map', ''], {
    regions: [{ _id: 'rg1', name: 'Kerala', code: 'KL1', status: 'active', states: [{ state: 'Kerala', wholeState: true, districts: [], cities: [{ name: 'Kochi', territory: 'Kochi city', territoryId: 't1', distributor: 'Asha Map Distributors', retailers: 3, leads: 2 }] }] }],
    pincodeTerritories: [],
    unassignedTerritories: [],
  });
  // A distributor's performance reviews and plans (P1 step 9).
  client.setQueryData(['my-performance-reviews'], {
    reviews: [{ _id: 'r1', period: '2026-11', status: 'shared', outcome: 'needs_improvement', strengths: 'Renewals', concerns: 'Activation below target', scorecard: { score: 61, components: [{ key: 'activation', label: 'Activation', achievement: 55, scored: true }] } }],
    plans: [{ _id: 'p1', title: 'Lift activation plan', status: 'open', reason: '', startDate: '2026-12-01', endDate: '2027-01-31', checkInEveryDays: 14, nextCheckInAt: '2026-12-20', goals: [{ _id: 'g1', metric: 'activationRate', label: 'Campaign activation', target: 70, dueDate: '2027-01-31', status: 'open' }], checkIns: [] }],
  });
  // Commission approval and payouts (P1 step 8).
  client.setQueryData(['admin-network', 'commission-queue', 'approve'], {
    earners: [{ _id: 'd1', name: 'Asha Payout Distributors', role: 'Distributor', status: 'active', bank: { hasDetails: true, verified: false }, pending: { total: 838.6, count: 4 }, approved: { total: 0, count: 0 }, paid: { total: 0, count: 0 }, readyToPay: { total: 0, count: 0 } }],
  });
  // Earnings (P1 step 7), this IST month.
  const istNow = new Date(Date.now() + 330 * 60 * 1000);
  const thisMonth = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, '0')}`;
  client.setQueryData(['sd-earnings', thisMonth, ''], {
    month: thisMonth,
    summary: { month: thisMonth, accruingThisMonth: 41.98, pending: 41.98, approved: 120, paid: 300, total: 461.98 },
    months: [thisMonth],
    subordinates: null,
    lines: [{ _id: 'l1', date: '2026-12-10T10:00:00Z', kind: 'override', kindLabel: 'Override', basis: 'payment', basisLabel: 'Plan payment', retailer: 'Kochi Mart Earnings', fromDistributor: 'Asha', planType: 'CORE', base: 2099, rate: 2, amount: 41.98, status: 'pending', disputable: true }],
  });
  // Support tickets (P1 step 6), the Super Distributor's Network view.
  client.setQueryData(['tickets', 'network', 'open'], {
    total: 1, page: 1, limit: 50, counts: { open: 1, closed: 4, escalatedOpen: 0, pendingAtNetwork: 1 },
    metrics: { month: '2026-12', raised: 3, resolved: 4, resolvedWithoutScratchX: 3, resolvedWithoutScratchXRate: 75, escalated: 1, escalationsWithinSla: 1, escalationsWithinSlaRate: 100, slaHours: 48, medianResolutionHours: 6.5 },
    tickets: [{ _id: 't1', subject: 'QR not scanning at Kochi Mart', category: 'QR', priority: 'High', status: 'Open', level: 'network', requesterRole: 'Sales_Executive', requesterId: { name: 'Kiran' }, updatedAt: '2026-12-15T10:00:00Z' }],
  });
  // Network campaign monitor (P1 step 5).
  client.setQueryData(['sd-network', 'campaigns', '', { tab: 'active', kind: 'all', distributorId: '', q: '', page: 1, limit: 25 }], {
    counts: { active: 2, upcoming: 1, paused: 0, completed: 4 }, kindCounts: { instant_win: 1, lucky_draw: 1 }, endingSoon: 1, total: 2, page: 1, limit: 25,
    campaigns: [
      { _id: 'c1', kind: 'instant_win', name: 'Diwali Scratch', tab: 'active', status: 'active', retailer: { _id: 'm1', name: 'Kochi Mart' }, distributor: { _id: 'd1', name: 'Asha' }, startDate: '2026-12-01', endDate: '2026-12-20', endingSoon: true, scans: 12, qrScans: 20, allocated: 100, used: 40, redeemed: 10, noScans: false },
      { _id: 'c2', kind: 'lucky_draw', name: 'Mega Draw', tab: 'active', status: 'active', drawType: 'digital', retailer: { _id: 'm1', name: 'Kochi Mart' }, distributor: null, startDate: '2026-12-01', endDate: '2026-12-25', drawDate: '2026-12-26', entries: 30, eligible: 28, entryTarget: 500, winners: 0, redeemed: 0, noScans: false },
    ],
  });
  // Tasks (P1 step 3), for the signed-in account's "Mine / Overdue" view.
  client.setQueryData(['tasks', 'mine', 'overdue'], {
    total: 1, page: 1, limit: 100, counts: { overdue: 1, today: 0, upcoming: 2, done: 3 },
    tasks: [{ _id: 't1', type: 'follow_up', title: 'Follow up: Kochi Mart', relatedType: 'Lead', status: 'open', dueAt: '2026-12-13T05:30:00Z', assignedTo: { _id: 'x', name: 'Someone' }, assignedBy: null }],
  });
  client.setQueryData(['task-assignees'], { assignees: [] });
  // A Sales Executive's own pages (P1 step 2).
  client.setQueryData(['my-retailers', { tab: 'all', q: '', limit: '100' }], { counts: { all: 1, awaiting_first_campaign: 0, renewals: 0 }, total: 1, page: 1, limit: 100, retailers: [retailer] });
  client.setQueryData(['my-performance'], {
    month: '2026-12',
    leads: { total: 4, open: 2, won: 1, lost: 1, meetings: 1, conversionRate: 25, byStage: { 'New Lead': 1, Contacted: 1, Converted: 1, Lost: 1 } },
    thisMonth: { newLeads: 2, converted: 1, activated: 0 },
    followUps: { overdue: 2, dueToday: 1, next7Days: 1, noneSet: 0 },
    retailers: { total: 3, paying: 2 },
    tasks: { done: 4, onTime: 3, onTimeRate: 75, overdue: 2 },
  });
  // Sales Executives of the signed-in Distributor (hooks/queries/useSalesExecutivesQuery.js).
  client.setQueryData(['sales-executives', 'sd1'], { executives: [{ _id: 'e1', name: 'Kiran S', status: 'active' }, { _id: 'e2', name: 'Old Exec', status: 'deactivated' }] });
  client.setQueryData(['admin-network', 'overview', 'this_month'], {
    period: 'this_month',
    totals: { mrr: 840000, superDistributors: 1, distributors: 15, activeDistributors: 12, payingRetailers: 420 },
    superDistributors: [{ _id: 'x1', name: 'South Partners', status: 'active', region: 'South (S1)', ...dashboard }],
  });
  return client;
}

const render = (element) =>
  renderToString(React.createElement(QueryClientProvider, { client: withData() }, element));

const pages = [
  ['Super Distributors list', '@/app/(dashboard)/admin-super-distributors/page', 'South Partners'],
  ['Super Distributor detail', '@/app/(dashboard)/admin-super-distributors/[id]/page', 'Blr Dist'],
  ['regions list', '@/app/(dashboard)/admin-regions/page', 'SOUTH-1'],
  ['region detail', '@/app/(dashboard)/admin-regions/[id]/page', 'Kochi'],
  ['Super Distributor network', '@/app/(dashboard)/sd-network/page', 'Blr Dist'],
  ['Super Distributor distributor detail', '@/app/(dashboard)/sd-network/distributors/[id]/page', 'Kochi Mart'],
  ['Super Distributor retailers', '@/app/(dashboard)/sd-retailers/page', 'Kochi Mart'],
  ['Requests', '@/app/(dashboard)/requests/page', 'APR-2K26-123456'],
  ['Approvals inbox', '@/app/(dashboard)/admin-approvals/page', 'Terminate a distributor'],
  ['Regional Overview', '@/app/(dashboard)/sd-overview/page', '₹8,40,000'],
  ['Revenue', '@/app/(dashboard)/sd-revenue/page', 'Kochi Mart'],
  ['Reports', '@/app/(dashboard)/sd-reports/page', 'Revenue by distributor'],
  ['Network overview (admin)', '@/app/(dashboard)/admin-network/page', 'South Partners'],
  ['Network leads', '@/app/(dashboard)/sd-leads/page', 'Lead Shop'],
  ['Tasks', '@/app/(dashboard)/tasks/page', 'Follow up: Kochi Mart'],
  ['Network campaigns', '@/app/(dashboard)/sd-campaigns/page', 'Mega Draw'],
  ['Support tickets', '@/app/(dashboard)/tickets/page', 'QR not scanning at Kochi Mart'],
  ['Earnings', '@/app/(dashboard)/sd-earnings/page', 'Kochi Mart Earnings'],
  ['Territories', '@/app/(dashboard)/sd-territories/page', 'Asha Map Distributors'],
  ['Compliance', '@/app/(dashboard)/sd-compliance/page', 'Lead in another distributor territory'],
  ['Feedback', '@/app/(dashboard)/feedback/page', 'Bulk QR print please'],
  ['Performance reviews (distributor)', '@/app/(dashboard)/performance/page', 'Lift activation plan'],
  ['Commission and payouts (admin)', '@/app/(dashboard)/admin-payouts/page', 'Asha Payout Distributors'],
  ['My Retailers (Sales Executive)', '@/app/(dashboard)/my-retailers/page', 'Kochi Mart'],
  ['My Performance (Sales Executive)', '@/app/(dashboard)/my-performance/page', 'Leads by stage'],
  ['My Scorecard', '@/app/(dashboard)/sd-scorecard/page', 'No target set'],
  ['Targets', '@/app/(dashboard)/sd-targets/page', 'Blr Dist'],
  ['Scorecard settings (admin)', '@/app/(dashboard)/admin-network-settings/page', 'Distributor scorecard'],
];

describe('Super Distributor network pages', () => {
  it.each(pages)('server-renders the %s page with data', (_name, modulePath, expectedText) => {
    const Page = require(modulePath).default;
    expect(render(React.createElement(Page))).toContain(expectedText);
  });

  it('server-renders the shared form pieces', () => {
    const AdminModal = require('@/components/network/AdminModal').default;
    const { Field, StatusBadge } = require('@/components/network/AdminModal');
    const ReasonField = require('@/components/network/ReasonField').default;
    const PlacesEditor = require('@/components/network/PlacesEditor').default;
    const RegionFormModal = require('@/components/network/RegionFormModal').default;
    const noop = () => {};

    const html = render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          AdminModal,
          { title: 'Edit', submitLabel: 'Save', onClose: noop, onSubmit: noop },
          React.createElement(Field, { label: 'Name', id: 'n' }, React.createElement('input', { id: 'n' })),
          React.createElement(ReasonField, { value: '', onChange: noop })
        ),
        React.createElement(StatusBadge, { status: 'active' }),
        React.createElement(PlacesEditor, { label: 'Cities', noun: 'city', places: [{ state: 'Kerala', name: 'Kochi' }], onChange: noop }),
        React.createElement(RegionFormModal, { region, onClose: noop })
      )
    );
    expect(html).toContain('saved in the audit log');
    expect(html).toContain('Kochi');
    expect(html).toContain('Edit South India');
  });

  it('server-renders the request form for each type, and the request drawer', () => {
    const NewRequestModal = require('@/components/approvals/NewRequestModal').default;
    const RequestDetail = require('@/components/approvals/RequestDetail').default;
    const noop = () => {};
    const types = [
      'APPOINT_DISTRIBUTOR', 'ASSIGN_TERRITORY', 'EXPAND_REGION', 'TRANSFER_DISTRIBUTOR', 'TRANSFER_SALES_EXECUTIVE',
      'TRANSFER_RETAILER', 'SUSPEND_DISTRIBUTOR', 'TERMINATE_DISTRIBUTOR', 'SUSPEND_RETAILER', 'REACTIVATE_ACCOUNT', 'DEACTIVATE_ACCOUNT',
    ];
    for (const type of types) {
      const html = render(React.createElement(NewRequestModal, { onClose: noop, initial: { type, payload: {} }, locked: { merchantId: 'Kochi Mart' } }));
      expect(html).toContain('New request');
    }
    // A reviewer sees forward/return; the failed execution is explained.
    const drawer = render(React.createElement(RequestDetail, { id: 'r1', onClose: noop }));
    expect(drawer).toContain('Forward, recommend approve');
    expect(drawer).toContain('Mysuru Dist');
    expect(drawer).toContain('nothing was changed');
    // Super_Admin sees the decision buttons instead.
    mockAccount = { _id: 'admin1', role: 'Super_Admin', name: 'Admin' };
    const adminDrawer = render(React.createElement(RequestDetail, { id: 'r1', onClose: noop }));
    expect(adminDrawer).toContain('Approve and apply');
    expect(adminDrawer).not.toContain('Forward, recommend approve');
    mockAccount = { _id: 'sd1', role: 'Super_Distributor', name: 'Ravi' };
  });

  it('server-renders the retailer’s Sales Executive picker', () => {
    const SalesExecutivePicker = require('@/components/network/SalesExecutivePicker').default;
    const html = render(React.createElement(SalesExecutivePicker, { merchantId: 'm1', current: { _id: 'e1', name: 'Kiran S' } }));
    expect(html).toContain('Kiran S');
    expect(html).toContain('Not assigned');
    expect(html).not.toContain('Old Exec'); // inactive executives aren't offered
  });
});
