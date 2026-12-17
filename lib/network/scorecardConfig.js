/**
 * Scorecard and target definitions (docs/super-distributor.md, "Targets and scorecards").
 * Plain data, safe on the client, so the pages and the server share one list.
 */

// What a target can be set on. additive: a distributor's targets add up to a network total
// (the "within limits" sum rule applies); otherwise it is a rate in % (capped at 100).
export const TARGET_METRICS = {
  revenue: { label: 'Revenue', unit: 'inr', additive: true, levels: ['Super_Distributor', 'Distributor'] },
  newPayingRetailers: { label: 'New paying retailers', unit: 'count', additive: true, levels: ['Super_Distributor', 'Distributor'] },
  newDistributors: { label: 'New distributors', unit: 'count', additive: true, levels: ['Super_Distributor'] },
  newTerritories: { label: 'New territories covered', unit: 'count', additive: true, levels: ['Super_Distributor'] },
  renewalRate: { label: 'Renewal rate', unit: 'pct', additive: false, levels: ['Super_Distributor', 'Distributor'] },
  activationRate: { label: 'Campaign activation', unit: 'pct', additive: false, levels: ['Super_Distributor', 'Distributor'] },
  leadConversionRate: { label: 'Lead conversion', unit: 'pct', additive: false, levels: ['Super_Distributor', 'Distributor'] },
};

export const metricsFor = (role) => Object.keys(TARGET_METRICS).filter((m) => TARGET_METRICS[m].levels.includes(role));

// Section 6.1: the Super Distributor scorecard (100 points).
export const SD_COMPONENTS = [
  { key: 'revenueGrowth', label: 'Regional revenue growth', measure: 'Regional revenue vs revenue target' },
  { key: 'retailerAcquisition', label: 'Retailer acquisition', measure: 'New paying retailers vs target' },
  { key: 'distributorPerformance', label: 'Distributor network performance', measure: 'Average distributor scorecard' },
  { key: 'retention', label: 'Retailer retention and renewals', measure: 'Renewal rate vs target' },
  { key: 'activation', label: 'Campaign activation and adoption', measure: 'Activation % vs target' },
  { key: 'networkExpansion', label: 'Network expansion', measure: 'New distributors + new territories vs target' },
  { key: 'salesProductivity', label: 'Sales productivity and training', measure: 'Lead conversion of network Sales Executives vs target' },
  { key: 'compliance', label: 'Compliance and governance', measure: '100 minus points for open compliance flags, policy rejections and rejected documents' },
  { key: 'reporting', label: 'Reporting and operational management', measure: 'Average of: network tasks and follow-ups done on time, and escalations resolved within the SLA' },
];

export const DEFAULT_SD_WEIGHTS = {
  revenueGrowth: 20,
  retailerAcquisition: 15,
  distributorPerformance: 15,
  retention: 15,
  activation: 10,
  networkExpansion: 10,
  salesProductivity: 5,
  compliance: 5,
  reporting: 5,
};

// Section 6.2: the Distributor scorecard (feeds the "Distributor performance" bars).
export const DISTRIBUTOR_COMPONENTS = [
  { key: 'revenue', label: 'Revenue', measure: 'Revenue vs target' },
  { key: 'newPayingRetailers', label: 'New paying retailers', measure: 'New paying retailers vs target' },
  { key: 'activation', label: 'Activation', measure: 'Activation % vs target' },
  { key: 'renewals', label: 'Renewals', measure: 'Renewal rate vs target' },
  { key: 'leadConversion', label: 'Lead conversion', measure: 'Lead conversion vs target' },
];

export const DEFAULT_DISTRIBUTOR_WEIGHTS = { revenue: 35, newPayingRetailers: 25, activation: 15, renewals: 15, leadConversion: 10 };

export const NETWORK_SETTING_DEFAULTS = {
  activeWindowDays: 30, // D3
  renewalGraceDays: 15, // D5
  upcomingRenewalDays: 30,
  atRiskInactiveDays: 30, // retention: paying, no customer activity in this many days
  escalationSlaHours: 48, // support: escalations resolved within this many hours
  // Compliance score = 100 minus: each open flag by severity, each policy rejection and each
  // rejected document in the month (P1 step 11).
  complianceFlagLow: 2,
  complianceFlagMedium: 5,
  complianceFlagHigh: 10,
  compliancePolicyRejection: 5,
  complianceDocumentRejected: 3,
  // Revenue forecast: % chance an open lead at each stage pays (P1 step 14).
  forecastNewLead: 5,
  forecastContacted: 10,
  forecastMeetingScheduled: 25,
  forecastDemoCompleted: 40,
  forecastProposalShared: 60,
  forecastNegotiation: 75,
  targetMaxMultiplier: 2, // a distributor target may be at most 2x its last-3-month average
  defaultRenewalTarget: 85, // %; used when no renewal target is set
  defaultActivationTarget: 75, // %; used when no activation target is set
  sdCanSeeSubordinateEarnings: false,
  sdScorecardWeights: DEFAULT_SD_WEIGHTS,
  distributorScorecardWeights: DEFAULT_DISTRIBUTOR_WEIGHTS,
};

/** Throws a message unless every component has a whole-number weight 0-100 and they add up to 100. */
export function weightsProblem(weights, components) {
  const keys = components.map((c) => c.key);
  for (const k of keys) {
    const w = weights?.[k];
    if (!Number.isInteger(w) || w < 0 || w > 100) return `Give "${components.find((c) => c.key === k).label}" a whole-number weight from 0 to 100.`;
  }
  const extra = Object.keys(weights || {}).filter((k) => !keys.includes(k));
  if (extra.length) return `Unknown component: ${extra.join(', ')}`;
  const total = keys.reduce((t, k) => t + weights[k], 0);
  return total === 100 ? null : `The weights add up to ${total}; they must add up to 100.`;
}
