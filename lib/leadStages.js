/**
 * The lead pipeline (spec KRA 06). Plain data with no imports, so the model, the API,
 * the screens and the plain-node migration all use the same list.
 *
 *   New Lead → Contacted → Meeting Scheduled → Demo Completed → Proposal Shared
 *   → Negotiation → Converted → Activated        (or Lost, with a reason)
 *
 * Converted is set when a lead becomes a retailer account (the convert action).
 * Activated is set automatically when that retailer's first campaign goes live
 * (lib/services/network/leadLifecycle.js). Neither can be picked by hand.
 */
export const LEAD_STATUSES = [
  'New Lead',
  'Contacted',
  'Meeting Scheduled',
  'Demo Completed',
  'Proposal Shared',
  'Negotiation',
  'Converted',
  'Activated',
  'Lost',
];

/** Stages a person can move a lead to by hand. */
export const MANUAL_LEAD_STATUSES = LEAD_STATUSES.filter((s) => s !== 'Converted' && s !== 'Activated');

/** Won: the lead became a retailer. */
export const WON_LEAD_STATUSES = ['Converted', 'Activated'];

/** Finished: no more follow-ups. */
export const CLOSED_LEAD_STATUSES = ['Converted', 'Activated', 'Lost'];

/** Still being worked. */
export const OPEN_LEAD_STATUSES = LEAD_STATUSES.filter((s) => !CLOSED_LEAD_STATUSES.includes(s));

/** A meeting or demo is booked or done. */
export const MEETING_LEAD_STATUSES = ['Meeting Scheduled', 'Demo Completed'];

/** The funnel, in order (Lost is shown separately). */
export const FUNNEL_LEAD_STATUSES = LEAD_STATUSES.filter((s) => s !== 'Lost');

/**
 * Old pipeline → new (mapped by meaning). "Follow-up Pending" was really "contacted,
 * with a follow-up date", and the date itself is kept on the lead.
 */
export const LEGACY_LEAD_STATUS_MAP = {
  'Follow-up Pending': 'Contacted',
  'Demo Scheduled': 'Meeting Scheduled',
  'Demo Done': 'Demo Completed',
  Interested: 'Proposal Shared',
  'Plan Discussed': 'Negotiation',
  'Not Interested': 'Lost',
};

export const LOST_NOT_INTERESTED = 'Not interested';

/** The new status for any status, old or new. */
export function currentLeadStatus(status) {
  return LEGACY_LEAD_STATUS_MAP[status] || status;
}

/**
 * A status filter as stored values: each stage plus the old names that map to it (so leads
 * not migrated yet still match). "open" means every open stage.
 */
export function expandLeadStatusFilter(statuses) {
  const wanted = new Set();
  for (const s of statuses) {
    const stages = s === 'open' ? OPEN_LEAD_STATUSES : [currentLeadStatus(s)];
    for (const stage of stages) {
      wanted.add(stage);
      for (const [old, now] of Object.entries(LEGACY_LEAD_STATUS_MAP)) if (now === stage) wanted.add(old);
    }
  }
  return [...wanted];
}
