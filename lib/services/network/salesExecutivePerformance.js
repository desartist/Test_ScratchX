/**
 * "My Performance" for a Sales Executive (spec KRA 04), from the leads assigned to them and
 * the retailers they own (their network scope). The Super Distributor's Sales Executive view
 * uses the same figures (networkReadService).
 */
import Lead from '@/models/leadModel';
import Account from '@/models/accountModel';
import { currentLeadStatus, LEAD_STATUSES, WON_LEAD_STATUSES, OPEN_LEAD_STATUSES, MEETING_LEAD_STATUSES } from '@/lib/leadStages';
import { istMonth } from './metrics';
import { currentSubscriptions, isPaying } from './retailerStatus';
import { taskStats } from './taskService';

const DAY = 864e5;
const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

export async function salesExecutivePerformance(scope, { accountId, now = new Date() } = {}) {
  const month = istMonth(now);
  const [leads, retailers, tasks] = await Promise.all([
    Lead.find(scope.filters.leads).select('status createdAt convertedAt activatedAt nextFollowUpDate demoDate').lean(),
    Account.find(scope.filters.merchants).select('_id').lean(),
    // Tasks closed this month and how many on time (follow-ups and assigned tasks).
    accountId ? taskStats({ assignedTo: accountId }, { since: month.start, now }) : null,
  ]);
  const subs = await currentSubscriptions(retailers.map((r) => r._id));

  const stage = (l) => currentLeadStatus(l.status);
  const byStage = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
  for (const l of leads) byStage[stage(l)] = (byStage[stage(l)] || 0) + 1;
  const open = leads.filter((l) => OPEN_LEAD_STATUSES.includes(stage(l)));
  const won = leads.filter((l) => WON_LEAD_STATUSES.includes(stage(l)));
  const inMonth = (d) => d && new Date(d) >= month.start && new Date(d) < month.end;
  const endOfToday = new Date(now.getTime() + DAY);

  return {
    month: month.key,
    leads: {
      total: leads.length,
      open: open.length,
      won: won.length,
      lost: byStage.Lost || 0,
      byStage,
      meetings: leads.filter((l) => MEETING_LEAD_STATUSES.includes(stage(l))).length,
      conversionRate: rate(won.length, leads.length),
    },
    thisMonth: {
      newLeads: leads.filter((l) => inMonth(l.createdAt)).length,
      converted: leads.filter((l) => inMonth(l.convertedAt)).length,
      activated: leads.filter((l) => inMonth(l.activatedAt)).length,
    },
    followUps: {
      overdue: open.filter((l) => l.nextFollowUpDate && new Date(l.nextFollowUpDate) < now).length,
      dueToday: open.filter((l) => l.nextFollowUpDate && new Date(l.nextFollowUpDate) >= now && new Date(l.nextFollowUpDate) < endOfToday).length,
      next7Days: open.filter((l) => l.nextFollowUpDate && new Date(l.nextFollowUpDate) >= now && new Date(l.nextFollowUpDate) < new Date(now.getTime() + 7 * DAY)).length,
      noneSet: open.filter((l) => !l.nextFollowUpDate).length,
    },
    tasks: tasks || { done: 0, onTime: 0, onTimeRate: null, overdue: 0 },
    retailers: {
      total: retailers.length,
      paying: retailers.filter((r) => isPaying(subs.get(String(r._id)), now)).length,
    },
  };
}
