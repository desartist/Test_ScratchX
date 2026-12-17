/**
 * Scorecards (docs/super-distributor.md, "Targets and scorecards").
 *
 * Score = Σ (weight × achievement) over the components that can be scored, where
 * achievement = actual ÷ target, capped at 100%. A component with no target or no data is
 * "Not scored": it is left out and the remaining weights are re-normalised to 100, so a
 * missing target never counts as a zero.
 */
import Account from '@/models/accountModel';
import ScorecardSnapshot from '@/models/scorecardSnapshotModel';
import { SD_COMPONENTS, DISTRIBUTOR_COMPONENTS } from '@/lib/network/scorecardConfig';
import { monthActuals, networkSettings, istMonthFromKey, monthKeyOf } from './metrics';
import { targetsFor } from './targetService';
import Task from '@/models/taskModel';
import { supportMetrics } from './supportService';
import { complianceMeasures } from './complianceService';

const key = (id) => String(id);
const round1 = (n) => Math.round(n * 10) / 10;

/** actual ÷ target as a %, capped at 100; null when it can't be measured. */
export function achievement(actual, target) {
  if (actual === null || actual === undefined || target === null || target === undefined || target <= 0) return null;
  return Math.min(100, round1((actual / target) * 100));
}

/**
 * components: [{ key, achievement (null = not scored), ...anything }]
 * weights: { key: weight } adding to 100.
 * Returns { score | null, renormalised, components: [... + weight, effectiveWeight, points, scored] }.
 */
export function computeScore(components, weights) {
  const scored = components.filter((c) => c.achievement !== null && c.achievement !== undefined && (weights[c.key] || 0) > 0);
  const scoredWeight = scored.reduce((t, c) => t + weights[c.key], 0);
  const out = components.map((c) => {
    const weight = weights[c.key] || 0;
    const isScored = scored.includes(c);
    const effectiveWeight = isScored && scoredWeight ? round1((weight / scoredWeight) * 100) : 0;
    const capped = isScored ? Math.min(100, c.achievement) : null;
    return { ...c, achievement: capped, weight, effectiveWeight, scored: isScored, points: isScored ? round1((effectiveWeight * capped) / 100) : null };
  });
  return {
    score: scoredWeight ? round1(scored.reduce((t, c) => t + (weights[c.key] / scoredWeight) * Math.min(100, c.achievement), 0)) : null,
    renormalised: scoredWeight > 0 && scoredWeight < 100,
    components: out,
  };
}

const NOT_SCORED = { noTarget: 'No target set', noData: 'Nothing to measure this month', later: 'Arrives in a later phase' };

function component(def, { actual, target, achievementValue, reason }) {
  const a = achievementValue !== undefined ? achievementValue : achievement(actual, target);
  return {
    key: def.key,
    label: def.label,
    measure: def.measure,
    actual: actual ?? null,
    target: target ?? null,
    achievement: a,
    notScoredReason: a === null ? reason || (target === null || target === undefined ? NOT_SCORED.noTarget : NOT_SCORED.noData) : null,
  };
}

const def = (list, k) => list.find((c) => c.key === k);

/**
 * "Reporting and operational management" (P1 steps 3 and 6): the average of
 *  - network tasks and follow-ups completed in the month that were on time, and
 *  - escalations to ScratchX in the month resolved within the SLA (escalationSlaHours).
 * Each is already a %, so there is no target; with neither measurable it is not scored.
 */
export async function operationalMeasures(scope, monthKey, settings) {
  const { start, end } = istMonthFromKey(monthKey);
  const inNetwork = { distributorId: { $in: scope.distributorIds || [] } };
  const [done, onTime, support] = await Promise.all([
    Task.countDocuments({ ...inNetwork, status: 'done', completedAt: { $gte: start, $lt: end } }),
    Task.countDocuments({ ...inNetwork, status: 'done', onTime: true, completedAt: { $gte: start, $lt: end } }),
    supportMetrics(scope.superDistributorId, { start, end, slaHours: settings.escalationSlaHours }),
  ]);
  const tasksOnTimeRate = done ? round1((onTime / done) * 100) : null;
  const parts = [tasksOnTimeRate, support.escalationsWithinSlaRate].filter((v) => v !== null && v !== undefined);
  return {
    tasksDone: done,
    tasksOnTimeRate,
    escalations: support.escalated,
    escalationsWithinSlaRate: support.escalationsWithinSlaRate,
    resolvedWithoutScratchXRate: support.resolvedWithoutScratchXRate,
    score: parts.length ? round1(parts.reduce((a, b) => a + b, 0) / parts.length) : null,
  };
}

/** One distributor's components (section 6.2) from its actuals row and targets. */
function distributorComponents(row, targets, settings) {
  const renewalTarget = targets.renewalRate ?? settings.defaultRenewalTarget;
  const activationTarget = targets.activationRate ?? settings.defaultActivationTarget;
  return [
    component(def(DISTRIBUTOR_COMPONENTS, 'revenue'), { actual: row.revenue, target: targets.revenue }),
    component(def(DISTRIBUTOR_COMPONENTS, 'newPayingRetailers'), { actual: row.newPayingRetailers, target: targets.newPayingRetailers }),
    component(def(DISTRIBUTOR_COMPONENTS, 'activation'), { actual: row.activationRate, target: activationTarget }),
    component(def(DISTRIBUTOR_COMPONENTS, 'renewals'), { actual: row.renewal?.rate ?? null, target: renewalTarget }),
    component(def(DISTRIBUTOR_COMPONENTS, 'leadConversion'), { actual: row.leadConversionRate, target: targets.leadConversionRate }),
  ];
}

/** Every distributor's scorecard for one month (live). */
export async function distributorScorecards(scope, monthKey, { now = new Date(), actuals, settings } = {}) {
  const s = settings || (await networkSettings());
  const a = actuals || (await monthActuals(scope, monthKey, { now }));
  const targets = await targetsFor(a.byDistributor.map((r) => r._id), monthKey);
  return a.byDistributor.map((row) => {
    const result = computeScore(distributorComponents(row, targets.get(key(row._id)) || {}, s), s.distributorScorecardWeights);
    return { _id: row._id, name: row.name, status: row.status, score: result.score, renormalised: result.renormalised, components: result.components };
  });
}

/** The Super Distributor's scorecard for one month (live), with its distributors' scores. */
export async function superDistributorScorecard(scope, monthKey, { now = new Date() } = {}) {
  istMonthFromKey(monthKey);
  const settings = await networkSettings();
  const actuals = await monthActuals(scope, monthKey, { now });
  const [targetsMap, distributors, operational, compliance] = await Promise.all([
    targetsFor([scope.superDistributorId], monthKey),
    distributorScorecards(scope, monthKey, { now, actuals, settings }),
    operationalMeasures(scope, monthKey, settings),
    complianceMeasures(scope, monthKey, settings),
  ]);
  const t = targetsMap.get(key(scope.superDistributorId)) || {};
  const n = actuals.network;
  const scoredDistributors = distributors.filter((d) => d.score !== null);
  const avgDistributor = scoredDistributors.length ? round1(scoredDistributors.reduce((s2, d) => s2 + d.score, 0) / scoredDistributors.length) : null;
  const expansionTarget = t.newDistributors === undefined && t.newTerritories === undefined ? null : (t.newDistributors || 0) + (t.newTerritories || 0);

  const components = [
    component(def(SD_COMPONENTS, 'revenueGrowth'), { actual: n.revenue, target: t.revenue }),
    component(def(SD_COMPONENTS, 'retailerAcquisition'), { actual: n.newPayingRetailers, target: t.newPayingRetailers }),
    component(def(SD_COMPONENTS, 'distributorPerformance'), {
      actual: avgDistributor,
      target: null,
      achievementValue: avgDistributor,
      reason: 'No distributor could be scored yet',
    }),
    component(def(SD_COMPONENTS, 'retention'), { actual: n.renewal.rate, target: t.renewalRate ?? settings.defaultRenewalTarget }),
    component(def(SD_COMPONENTS, 'activation'), { actual: n.activationRate, target: t.activationRate ?? settings.defaultActivationTarget }),
    component(def(SD_COMPONENTS, 'networkExpansion'), { actual: n.newDistributors + n.newTerritories, target: expansionTarget }),
    component(def(SD_COMPONENTS, 'salesProductivity'), { actual: n.leadConversionRate, target: t.leadConversionRate }),
    // 100 minus deductions (P1 step 11): always measurable, 100 when there is nothing against it.
    component(def(SD_COMPONENTS, 'compliance'), { actual: compliance.score, target: null, achievementValue: compliance.score }),
    component(def(SD_COMPONENTS, 'reporting'), {
      actual: operational.score,
      target: null,
      achievementValue: operational.score,
      reason: 'No tasks completed or escalations this month',
    }),
  ];
  const result = computeScore(components, settings.sdScorecardWeights);
  return {
    month: monthKey,
    score: result.score,
    renormalised: result.renormalised,
    components: result.components,
    targets: t,
    actuals: n,
    operational,
    compliance,
    distributors: distributors.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
  };
}

/**
 * The last 6 months' scores ending with `monthKey`: stored snapshots where they exist,
 * computed live otherwise (the current month is always live).
 */
export async function scorecardTrend(scope, monthKey, { now = new Date() } = {}) {
  const month = istMonthFromKey(monthKey);
  const keys = Array.from({ length: 6 }, (_, i) => monthKeyOf(month.start, i - 5));
  const snapshots = await ScorecardSnapshot.find({ ownerId: scope.superDistributorId, period: { $in: keys } }).select('period score').lean();
  const stored = new Map(snapshots.map((s) => [s.period, s.score]));
  const current = monthKeyOf(now);
  const out = [];
  for (const k of keys) {
    if (k > current) out.push({ month: k, score: null, source: 'future' });
    else if (k !== current && stored.has(k)) out.push({ month: k, score: stored.get(k), source: 'snapshot' });
    else out.push({ month: k, score: (await superDistributorScorecard(scope, k, { now })).score, source: 'live' });
  }
  return out;
}

/**
 * Stores the month's scorecard for every Super Distributor and each of their distributors
 * (the monthly cron). Safe to run again: it overwrites that month's snapshot.
 */
export async function snapshotMonth(monthKey, { now = new Date(), scopeFor }) {
  const sds = await Account.find({ role: 'Super_Distributor' }).select('_id').lean();
  let written = 0;
  for (const sd of sds) {
    const scope = await scopeFor(sd._id);
    const card = await superDistributorScorecard(scope, monthKey, { now });
    await ScorecardSnapshot.updateOne(
      { ownerId: sd._id, period: monthKey },
      {
        $set: {
          ownerRole: 'Super_Distributor',
          networkSuperDistributorId: sd._id,
          score: card.score,
          components: card.components,
          inputs: { targets: card.targets, actuals: card.actuals },
          computedAt: new Date(),
        },
      },
      { upsert: true }
    );
    written += 1;
    for (const d of card.distributors) {
      await ScorecardSnapshot.updateOne(
        { ownerId: d._id, period: monthKey },
        { $set: { ownerRole: 'Distributor', networkSuperDistributorId: sd._id, score: d.score, components: d.components, inputs: {}, computedAt: new Date() } },
        { upsert: true }
      );
      written += 1;
    }
  }
  return { month: monthKey, written };
}

/** Puts each distributor's live score for the dashboard's month onto metrics.byDistributor. */
export async function withDistributorScores(scope, metrics, { now = new Date() } = {}) {
  const cards = await distributorScorecards(scope, metrics.mrr.month, { now });
  const scoreBy = new Map(cards.map((c) => [key(c._id), c.score]));
  return { ...metrics, byDistributor: metrics.byDistributor.map((d) => ({ ...d, score: scoreBy.get(key(d._id)) ?? null })) };
}
