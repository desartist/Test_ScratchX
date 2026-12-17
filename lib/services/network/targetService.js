/**
 * Monthly targets.
 *  - Only Super_Admin sets a Super Distributor's targets.
 *  - A Super Distributor sets their own Distributors' targets, "within limits":
 *      1. for an additive metric (revenue, new paying retailers) their Distributors'
 *         targets must add up to at least the Super Distributor's own target;
 *      2. no Distributor's target may be more than `targetMaxMultiplier` (default 2) ×
 *         that Distributor's average over the last 3 months (no history = no cap);
 *      3. rates are percentages, 0-100.
 *  - Targets can be set for the current month and the next 12, not for past months.
 *  - Quarters roll up from months: sums for additive metrics, averages for rates.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import BusinessTarget from '@/models/businessTargetModel';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { TARGET_METRICS, metricsFor } from '@/lib/network/scorecardConfig';
import { assertInScope } from './scope';
import { istMonthFromKey, monthKeyOf, monthActuals, actualFor, networkSettings } from './metrics';

const key = (id) => String(id);
// "₹4,20,000" for rupees, "40" for counts, in messages people read.
const show = (metric, n) =>
  TARGET_METRICS[metric].unit === 'inr' ? `₹${new Intl.NumberFormat('en-IN').format(n)}` : new Intl.NumberFormat('en-IN').format(n);

/** The months a target may be set for: this IST month and the next 12. */
export function assertEditablePeriod(period, now = new Date()) {
  istMonthFromKey(period);
  const first = monthKeyOf(now);
  const last = monthKeyOf(now, 12);
  if (period < first) throw new ValidationError('Targets for past months can no longer change.');
  if (period > last) throw new ValidationError('Targets can be set up to 12 months ahead.');
}

function cleanValue(metric, raw) {
  if (raw === null || raw === undefined || raw === '') return null; // clears the target
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new ValidationError(`${TARGET_METRICS[metric].label}: enter a number of 0 or more.`);
  if (TARGET_METRICS[metric].unit === 'pct' && value > 100) throw new ValidationError(`${TARGET_METRICS[metric].label}: a rate can't be over 100%.`);
  if (TARGET_METRICS[metric].unit !== 'pct' && !Number.isInteger(value)) throw new ValidationError(`${TARGET_METRICS[metric].label}: use a whole number.`);
  return value;
}

/** ownerId -> { metric: value } for one month. */
export async function targetsFor(ownerIds, period) {
  const rows = await BusinessTarget.find({ ownerId: { $in: ownerIds }, period }).select('ownerId metric value').lean();
  const out = new Map(ownerIds.map((id) => [key(id), {}]));
  for (const r of rows) out.get(key(r.ownerId))[r.metric] = r.value;
  return out;
}

async function upsert({ ownerId, ownerRole, networkSuperDistributorId, period, metric, value, actor }) {
  if (value === null) {
    await BusinessTarget.deleteOne({ ownerId, period, metric });
    return;
  }
  await BusinessTarget.updateOne(
    { ownerId, period, metric },
    { $set: { ownerRole, networkSuperDistributorId, value, setBy: actor._id, setByRole: actor.role } },
    { upsert: true }
  );
}

// ─── Super_Admin → Super Distributor ──────────────────────────────────────────

/** values: { metric: number | null }. Returns { before, after } for the audit log. */
export async function setSuperDistributorTargets(actor, sdId, period, values, { now = new Date() } = {}) {
  if (actor.role !== 'Super_Admin') throw new ValidationError('Only ScratchX sets Super Distributor targets.');
  if (!mongoose.isValidObjectId(sdId)) throw new NotFoundError('Super Distributor not found');
  const sd = await Account.findOne({ _id: sdId, role: 'Super_Distributor' }).select('_id').lean();
  if (!sd) throw new NotFoundError('Super Distributor not found');
  assertEditablePeriod(period, now);
  const allowed = metricsFor('Super_Distributor');
  const entries = Object.entries(values || {});
  if (!entries.length) throw new ValidationError('Set at least one target.');
  const before = (await targetsFor([sd._id], period)).get(key(sd._id));
  for (const [metric, raw] of entries) {
    if (!allowed.includes(metric)) throw new ValidationError(`Unknown target: ${metric}`);
    const value = cleanValue(metric, raw);
    await upsert({ ownerId: sd._id, ownerRole: 'Super_Distributor', networkSuperDistributorId: sd._id, period, metric, value, actor });
  }
  const after = (await targetsFor([sd._id], period)).get(key(sd._id));
  return { before, after };
}

// ─── Super Distributor → their Distributors ──────────────────────────────────

/** Each in-scope Distributor's last-3-month average and cap for every distributor metric. */
export async function distributorTargetLimits(scope, period, { now = new Date() } = {}) {
  const settings = await networkSettings();
  istMonthFromKey(period);
  // History = the last 3 finished months, whichever month the target is for.
  const previous = [1, 2, 3].map((n) => monthKeyOf(now, -n));
  const history = await Promise.all(previous.map((k) => monthActuals(scope, k, { now })));
  const limits = new Map();
  for (const metric of metricsFor('Distributor')) {
    for (const actuals of history) {
      for (const row of actuals.byDistributor) {
        const id = key(row._id);
        if (!limits.has(id)) limits.set(id, {});
        const entry = (limits.get(id)[metric] ||= { values: [] });
        const v = actualFor(row, metric);
        if (v !== null && v !== undefined) entry.values.push(v);
      }
    }
  }
  const out = new Map();
  for (const [id, metrics] of limits) {
    out.set(
      id,
      Object.fromEntries(
        Object.entries(metrics).map(([metric, { values }]) => {
          const average = values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null;
          const additive = TARGET_METRICS[metric].additive;
          const cap = additive ? (average ? Math.round(average * settings.targetMaxMultiplier) : null) : 100;
          return [metric, { average, cap }];
        })
      )
    );
  }
  return { limits: out, multiplier: settings.targetMaxMultiplier, months: previous };
}

/**
 * Sets one metric for several Distributors at once: rows [{ distributorId, value | null }].
 * Every row is checked first; nothing is saved unless all pass. A refusal lists each problem.
 */
export async function setDistributorTargets(actor, scope, period, metric, rows, { now = new Date() } = {}) {
  if (actor.role !== 'Super_Distributor') throw new ValidationError('Only a Super Distributor sets their distributors’ targets.');
  if (!metricsFor('Distributor').includes(metric)) throw new ValidationError(`Unknown distributor target: ${metric}`);
  assertEditablePeriod(period, now);
  if (!Array.isArray(rows) || !rows.length) throw new ValidationError('Send at least one distributor.');

  const problems = [];
  const clean = [];
  for (const row of rows) {
    await assertInScope(scope, 'distributor', row?.distributorId);
    try {
      clean.push({ distributorId: key(row.distributorId), value: cleanValue(metric, row.value) });
    } catch (error) {
      problems.push({ distributorId: key(row.distributorId), message: error.message });
    }
  }

  const { limits, multiplier } = await distributorTargetLimits(scope, period, { now });
  const meta = TARGET_METRICS[metric];
  if (meta.additive) {
    for (const row of clean) {
      const cap = limits.get(row.distributorId)?.[metric]?.cap;
      if (row.value !== null && cap && row.value > cap) {
        problems.push({
          distributorId: row.distributorId,
          message: `Above the limit of ${show(metric, cap)} (${multiplier}× their 3-month average of ${show(metric, limits.get(row.distributorId)[metric].average)}).`,
        });
      }
    }
    // The network's targets must add up to at least the Super Distributor's own.
    const own = (await targetsFor([scope.superDistributorId], period)).get(key(scope.superDistributorId))[metric];
    if (own !== undefined) {
      const distributorIds = scope.distributorIds.map(key);
      const existing = await targetsFor(distributorIds, period);
      const changed = new Map(clean.map((r) => [r.distributorId, r.value]));
      const total = distributorIds.reduce((sum, id) => sum + ((changed.has(id) ? changed.get(id) : existing.get(id)[metric]) || 0), 0);
      if (total < own) {
        problems.push({
          distributorId: null,
          message: `Your distributors' ${meta.label.toLowerCase()} targets add up to ${show(metric, total)}, below your own target of ${show(metric, own)}.`,
        });
      }
    }
  }

  if (problems.length) {
    const error = new ValidationError(problems.map((p) => p.message).join(' '));
    error.code = 'TARGET_LIMITS';
    error.details = problems;
    throw error;
  }

  const before = await targetsFor(clean.map((r) => r.distributorId), period);
  for (const row of clean) {
    await upsert({
      ownerId: row.distributorId,
      ownerRole: 'Distributor',
      networkSuperDistributorId: scope.superDistributorId,
      period,
      metric,
      value: row.value,
      actor,
    });
  }
  return {
    before: Object.fromEntries(clean.map((r) => [r.distributorId, before.get(r.distributorId)[metric] ?? null])),
    after: Object.fromEntries(clean.map((r) => [r.distributorId, r.value])),
  };
}

/** The targets page: own targets (read-only), each distributor's targets with limits. */
export async function targetsView(scope, period, { now = new Date() } = {}) {
  istMonthFromKey(period);
  const distributors = await Account.find(scope.filters.distributors).select('name email status profile.companyName').sort({ name: 1 }).lean();
  const [own, theirs, { limits, multiplier, months }] = await Promise.all([
    targetsFor([scope.superDistributorId], period),
    targetsFor(distributors.map((d) => d._id), period),
    distributorTargetLimits(scope, period, { now }),
  ]);
  let editable = true;
  try {
    assertEditablePeriod(period, now);
  } catch {
    editable = false;
  }
  return {
    period,
    editable,
    multiplier,
    averageOver: months,
    metrics: metricsFor('Distributor').map((m) => ({ key: m, ...TARGET_METRICS[m] })),
    ownMetrics: metricsFor('Super_Distributor').map((m) => ({ key: m, ...TARGET_METRICS[m] })),
    own: own.get(key(scope.superDistributorId)),
    distributors: distributors.map((d) => ({
      _id: d._id,
      name: d.profile?.companyName || d.name || d.email,
      status: d.status,
      targets: theirs.get(key(d._id)),
      limits: limits.get(key(d._id)) || {},
    })),
  };
}

/** Quarter roll-up of monthly targets: sums for additive metrics, averages for rates. */
export function rollupQuarter(monthlyTargets) {
  const out = {};
  for (const metric of Object.keys(TARGET_METRICS)) {
    const values = monthlyTargets.map((t) => t?.[metric]).filter((v) => v !== undefined && v !== null);
    if (!values.length) continue;
    out[metric] = TARGET_METRICS[metric].additive
      ? values.reduce((a, b) => a + b, 0)
      : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
  }
  return out;
}
