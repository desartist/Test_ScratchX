/**
 * Performance reviews and improvement plans (docs/super-distributor.md, P1 step 9; spec KRA 03).
 *
 * Reviews: a Super Distributor reviews one of their distributors for a month. The month's
 * distributor scorecard is copied in; they add strengths, concerns and an outcome, then share it
 * (locked from then on). The distributor sees shared reviews and acknowledges them, with an
 * optional comment. One review per distributor per month.
 *
 * Improvement plans: goals (a target on a measured metric, or free text) with due dates, and a
 * check-in every 7/14/30 days. The next check-in is a `check_in` task for the Super Distributor;
 * recording the check-in completes it (on time or late) and schedules the next until the plan
 * ends. Closing the plan (met / missed / closed) cancels the open check-in.
 *
 * Super_Admin reads everything through the same routes (read-only network view).
 */
import mongoose from 'mongoose';
import PerformanceReview, { REVIEW_OUTCOMES } from '@/models/performanceReviewModel';
import ImprovementPlan, { PLAN_GOAL_METRICS } from '@/models/improvementPlanModel';
import Task from '@/models/taskModel';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, NotFoundError, ConflictError, AuthorizationError } from '@/lib/errors';
import { TARGET_METRICS } from '@/lib/network/scorecardConfig';
import { assertInScope } from './scope';
import { distributorScorecards } from './scorecard';
import { monthActuals, monthKeyOf, istMonthFromKey } from './metrics';

const DAY = 24 * 60 * 60 * 1000;
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const company = (a) => a?.profile?.companyName || a?.name || a?.email || 'the distributor';
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

function writable(scope, actor) {
  if (scope.readOnly || actor.role !== 'Super_Distributor') throw new AuthorizationError('Only the Super Distributor can change reviews and plans.');
}

async function notify(ownerId, title, message) {
  try {
    await Notification.create({ ownerId, ownerType: 'distributor', type: 'other', title, message, actionUrl: '/performance', actionText: 'Open' });
  } catch (error) {
    console.error('[performanceService] notification failed:', error);
  }
}

// ─── Reviews ──────────────────────────────────────────────────────────────────

async function scorecardFor(scope, distributorId, period, now) {
  const rows = await distributorScorecards(scope, period, { now });
  const row = rows.find((r) => String(r._id) === String(distributorId));
  return {
    score: row?.score ?? null,
    renormalised: !!row?.renormalised,
    components: (row?.components || []).map((c) => ({ key: c.key, label: c.label, actual: c.actual, target: c.target, achievement: c.achievement, weight: c.effectiveWeight, scored: c.scored, notScoredReason: c.notScoredReason })),
    takenAt: now,
  };
}

function reviewFields(input) {
  const out = {};
  if (input.strengths !== undefined) out.strengths = clean(input.strengths, 3000);
  if (input.concerns !== undefined) out.concerns = clean(input.concerns, 3000);
  if (input.outcome !== undefined) {
    if (input.outcome !== null && !REVIEW_OUTCOMES.includes(input.outcome)) throw new ValidationError('Choose an outcome.');
    out.outcome = input.outcome;
  }
  return out;
}

export async function createReview(actor, scope, distributorId, input = {}, { now = new Date() } = {}) {
  writable(scope, actor);
  await assertInScope(scope, 'distributor', distributorId);
  const period = input.period || monthKeyOf(now, -1);
  istMonthFromKey(period);
  if (period > monthKeyOf(now)) throw new ValidationError('You can’t review a month that hasn’t started.');
  if (await PerformanceReview.exists({ distributorId, period })) throw new ConflictError(`There is already a review for ${period}.`);
  try {
    const review = await PerformanceReview.create({
      distributorId,
      superDistributorId: scope.superDistributorId,
      reviewerId: actor._id,
      period,
      scorecard: await scorecardFor(scope, distributorId, period, now),
      ...reviewFields(input),
    });
    return review.toObject();
  } catch (error) {
    if (error?.code === 11000) throw new ConflictError(`There is already a review for ${period}.`);
    throw error;
  }
}

async function ownReview(scope, id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Review not found');
  const review = await PerformanceReview.findById(id);
  if (!review) throw new NotFoundError('Review not found');
  await assertInScope(scope, 'distributor', review.distributorId);
  return review;
}

/** action: update (draft only; refreshScorecard to re-copy it) | share */
export async function updateReview(actor, scope, id, action, input = {}, { now = new Date() } = {}) {
  writable(scope, actor);
  const review = await ownReview(scope, id);
  if (review.status !== 'draft') throw new ConflictError('A shared review can’t be changed.');
  if (action === 'update') {
    Object.assign(review, reviewFields(input));
    if (input.refreshScorecard) review.scorecard = await scorecardFor(scope, review.distributorId, review.period, now);
  } else if (action === 'share') {
    Object.assign(review, reviewFields(input));
    if (!review.outcome) throw new ValidationError('Choose an outcome before sharing.');
    if (!review.strengths && !review.concerns) throw new ValidationError('Write the strengths or concerns before sharing.');
    Object.assign(review, { status: 'shared', sharedAt: now });
  } else {
    throw new ValidationError('Choose update or share.');
  }
  await review.save();
  if (action === 'share') await notify(review.distributorId, 'New performance review', `Your Super Distributor shared your review for ${review.period}. Please read and acknowledge it.`);
  return review.toObject();
}

// ─── Improvement plans ────────────────────────────────────────────────────────

function parseDate(value, what) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) throw new ValidationError(`Pick the ${what}.`);
  return d;
}

function planGoals(goals, endDate) {
  if (!Array.isArray(goals) || !goals.length) throw new ValidationError('Add at least one goal.');
  if (goals.length > 10) throw new ValidationError('Keep it to 10 goals.');
  return goals.map((g, i) => {
    if (!PLAN_GOAL_METRICS.includes(g.metric)) throw new ValidationError(`Goal ${i + 1}: choose what it measures.`);
    const measured = g.metric !== 'custom';
    const target = g.target === '' || g.target === null || g.target === undefined ? null : Number(g.target);
    if (measured && !(Number.isFinite(target) && target > 0)) throw new ValidationError(`Goal ${i + 1}: set a target above zero.`);
    if (measured && TARGET_METRICS[g.metric]?.unit === 'pct' && target > 100) throw new ValidationError(`Goal ${i + 1}: a rate can't be above 100%.`);
    const label = clean(g.label, 200) || (measured ? TARGET_METRICS[g.metric].label : '');
    if (!label) throw new ValidationError(`Goal ${i + 1}: describe it.`);
    const dueDate = g.dueDate ? parseDate(g.dueDate, `goal ${i + 1} due date`) : endDate;
    if (dueDate > endDate) throw new ValidationError(`Goal ${i + 1}: due after the plan ends.`);
    return { metric: g.metric, label, target: measured ? target : null, dueDate };
  });
}

async function scheduleCheckIn(plan, due, { session } = {}) {
  if (plan.status !== 'open' || !due || due > plan.endDate) {
    plan.nextCheckInAt = null;
    return null;
  }
  plan.nextCheckInAt = due;
  const distributor = await Account.findById(plan.distributorId).select('name email profile.companyName').lean();
  const n = plan.checkIns.length + 1;
  try {
    const [task] = await Task.create(
      [
        {
          type: 'check_in',
          title: `Check-in ${n}: ${company(distributor)} improvement plan`,
          notes: plan.title,
          assignedTo: plan.superDistributorId,
          assignedToRole: 'Super_Distributor',
          distributorId: plan.distributorId,
          superDistributorId: plan.superDistributorId,
          relatedType: 'ImprovementPlan',
          relatedId: plan._id,
          relatedLabel: plan.title,
          dueAt: due,
          sourceKey: `checkin:${plan._id}:${n}`,
          history: [{ event: 'created', detail: 'Improvement plan check-in', byName: 'ScratchX' }],
        },
      ],
      session ? { session } : {}
    );
    return task;
  } catch (error) {
    if (error?.code === 11000) return null; // already scheduled
    throw error;
  }
}

export async function createPlan(actor, scope, distributorId, input = {}, { now = new Date() } = {}) {
  writable(scope, actor);
  await assertInScope(scope, 'distributor', distributorId);
  const title = clean(input.title, 200);
  if (!title) throw new ValidationError('Give the plan a title.');
  const startDate = input.startDate ? parseDate(input.startDate, 'start date') : now;
  const endDate = parseDate(input.endDate, 'end date');
  if (endDate <= startDate) throw new ValidationError('The plan must end after it starts.');
  if (endDate - startDate > 366 * DAY) throw new ValidationError('Keep a plan to a year or less.');
  const every = Number(input.checkInEveryDays || 14);
  if (![7, 14, 30].includes(every)) throw new ValidationError('Check in every 7, 14 or 30 days.');
  let reviewId = null;
  if (input.reviewId) {
    const review = await ownReview(scope, input.reviewId);
    if (String(review.distributorId) !== String(distributorId)) throw new ValidationError('That review is for another distributor.');
    reviewId = review._id;
  }
  if (await ImprovementPlan.exists({ distributorId, status: 'open' })) throw new ConflictError('This distributor already has an open improvement plan. Close it first.');

  const plan = new ImprovementPlan({
    distributorId,
    superDistributorId: scope.superDistributorId,
    createdBy: actor._id,
    reviewId,
    title,
    reason: clean(input.reason, 3000),
    goals: planGoals(input.goals, endDate),
    startDate,
    endDate,
    checkInEveryDays: every,
  });
  await plan.save(); // first, so its check-in task never points at a plan that wasn't saved
  await scheduleCheckIn(plan, new Date(Math.max(startDate.getTime(), now.getTime()) + every * DAY));
  await plan.save();
  await notify(distributorId, 'Improvement plan', `Your Super Distributor set an improvement plan: ${title}. Please read and acknowledge it.`);
  return plan.toObject();
}

async function ownPlan(scope, id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Plan not found');
  const plan = await ImprovementPlan.findById(id);
  if (!plan) throw new NotFoundError('Plan not found');
  await assertInScope(scope, 'distributor', plan.distributorId);
  return plan;
}

/** This month's figures for the plan's measured goals. */
async function goalActuals(scope, plan, now) {
  const measured = plan.goals.filter((g) => g.metric !== 'custom');
  if (!measured.length) return {};
  const actuals = await monthActuals(scope, monthKeyOf(now), { now });
  const row = actuals.byDistributor.find((r) => String(r._id) === String(plan.distributorId)) || {};
  const value = { revenue: row.revenue, newPayingRetailers: row.newPayingRetailers, activationRate: row.activationRate, renewalRate: row.renewal?.rate ?? null, leadConversionRate: row.leadConversionRate };
  return Object.fromEntries(measured.map((g) => [String(g._id), value[g.metric] ?? null]));
}

/**
 * action: check_in { note, progress? } | close { status: met|missed|closed, note, goals?: { id: met|missed } }
 *       | update { reason?, endDate? } (open plans)
 */
export async function updatePlan(actor, scope, id, action, input = {}, { now = new Date() } = {}) {
  writable(scope, actor);
  const plan = await ownPlan(scope, id);
  if (plan.status !== 'open') throw new ConflictError('This plan is closed.');

  if (action === 'check_in') {
    const note = clean(input.note, 2000);
    if (!note) throw new ValidationError('Write what you discussed.');
    const progress = input.progress === undefined || input.progress === null || input.progress === '' ? null : Number(input.progress);
    if (progress !== null && !(progress >= 0 && progress <= 100)) throw new ValidationError('Progress is 0 to 100%.');
    plan.checkIns.push({ at: now, byId: actor._id, byName: actor.name || actor.email, note, progress, actuals: await goalActuals(scope, plan, now) });
    // The open check-in task is done (on time if by its due date); the next one is scheduled.
    const open = await Task.findOne({ type: 'check_in', relatedType: 'ImprovementPlan', relatedId: plan._id, status: 'open' });
    if (open) {
      Object.assign(open, { status: 'done', completedAt: now, completedBy: actor._id, onTime: now <= open.dueAt, outcome: note.slice(0, 200) });
      open.history.push({ event: 'completed', detail: 'Check-in recorded on the plan', byId: actor._id, byName: actor.name || actor.email, at: now });
      await open.save();
    }
    await scheduleCheckIn(plan, new Date(now.getTime() + plan.checkInEveryDays * DAY));
  } else if (action === 'close') {
    if (!['met', 'missed', 'closed'].includes(input.status)) throw new ValidationError('Choose met, missed or closed.');
    const note = clean(input.note, 2000);
    if (!note) throw new ValidationError('Say how the plan ended.');
    for (const g of plan.goals) {
      const verdict = input.goals?.[String(g._id)];
      if (verdict && !['met', 'missed'].includes(verdict)) throw new ValidationError('Each goal is met or missed.');
      if (verdict) g.status = verdict;
    }
    Object.assign(plan, { status: input.status, closedAt: now, closeNote: note, nextCheckInAt: null });
    await Task.updateMany(
      { type: 'check_in', relatedType: 'ImprovementPlan', relatedId: plan._id, status: 'open' },
      { $set: { status: 'cancelled' }, $push: { history: { event: 'cancelled', detail: 'Plan closed', byId: actor._id, byName: actor.name || actor.email, at: now } } }
    );
    await notify(plan.distributorId, 'Improvement plan closed', `"${plan.title}" was closed as ${input.status}. ${note}`);
  } else if (action === 'update') {
    if (input.reason !== undefined) plan.reason = clean(input.reason, 3000);
    if (input.endDate !== undefined) {
      const endDate = parseDate(input.endDate, 'end date');
      if (endDate <= now) throw new ValidationError('The new end date has to be in the future.');
      if (plan.goals.some((g) => g.dueDate > endDate)) throw new ValidationError('A goal is due after that date.');
      plan.endDate = endDate;
    }
  } else {
    throw new ValidationError('Choose check_in, close or update.');
  }
  await plan.save();
  return plan.toObject();
}

// ─── Reads ────────────────────────────────────────────────────────────────────

/** A distributor's reviews and plans, for its Super Distributor (or Super_Admin, read-only). */
export async function performanceFor(scope, distributorId) {
  await assertInScope(scope, 'distributor', distributorId);
  const [reviews, plans] = await Promise.all([
    PerformanceReview.find({ distributorId: oid(distributorId) }).sort({ period: -1 }).lean(),
    ImprovementPlan.find({ distributorId: oid(distributorId) }).sort({ createdAt: -1 }).lean(),
  ]);
  return { reviews, plans };
}

/** The distributor's own view: shared reviews (never drafts) and its plans. */
export async function myPerformance(distributorId) {
  const [reviews, plans] = await Promise.all([
    PerformanceReview.find({ distributorId: oid(distributorId), status: { $ne: 'draft' } }).sort({ period: -1 }).lean(),
    ImprovementPlan.find({ distributorId: oid(distributorId) }).sort({ createdAt: -1 }).lean(),
  ]);
  return { reviews, plans };
}

/** The distributor acknowledges a shared review or a plan (once), optionally with a comment. */
export async function acknowledge(actor, kind, id, { comment } = {}, { now = new Date() } = {}) {
  if (actor.role !== 'Distributor') throw new AuthorizationError('Only the distributor acknowledges its own reviews and plans.');
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Not found');
  const Model = kind === 'review' ? PerformanceReview : kind === 'plan' ? ImprovementPlan : null;
  if (!Model) throw new ValidationError('Choose a review or a plan.');
  const doc = await Model.findOne({ _id: id, distributorId: actor._id });
  if (!doc || (kind === 'review' && doc.status === 'draft')) throw new NotFoundError('Not found');
  if (doc.acknowledgedAt) throw new ConflictError('Already acknowledged.');
  Object.assign(doc, { acknowledgedAt: now, distributorComment: clean(comment, 2000) || null });
  if (kind === 'review') doc.status = 'acknowledged';
  await doc.save();
  try {
    await Notification.create({
      ownerId: doc.superDistributorId,
      ownerType: 'super_distributor',
      type: 'other',
      title: kind === 'review' ? 'Review acknowledged' : 'Improvement plan acknowledged',
      message: `${actor.name || actor.email} acknowledged ${kind === 'review' ? `the ${doc.period} review` : `"${doc.title}"`}${doc.distributorComment ? `: ${doc.distributorComment}` : '.'}`,
      actionUrl: `/sd-network/distributors/${actor._id}`,
      actionText: 'Open',
    });
  } catch (error) {
    console.error('[performanceService] notification failed:', error);
  }
  return doc.toObject();
}
