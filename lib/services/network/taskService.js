/**
 * Tasks and follow-ups (docs/super-distributor.md, P1 step 3).
 *
 * Follow-ups: a lead's next follow-up date is a `follow_up` task for whoever works the lead
 * (its Sales Executive, else its Distributor). Logging the next activity on the lead (a stage
 * change, a note, a new follow-up date, converting it) completes that task, and "on time"
 * means it was completed by its due time. A closed lead (won or lost) cancels it.
 *
 * Activities: assigned down the chain only.
 *  - A Super Distributor assigns to one of their distributors ("through the distributor").
 *  - A Distributor assigns to itself or one of its active Sales Executives, and can hand a
 *    task it was given to one of them.
 *  - A Sales Executive adds tasks for themselves.
 * Only the assignee completes a task. Follow-up tasks follow their lead: they can't be
 * completed, handed on or cancelled by hand. Other tasks can be cancelled by whoever
 * assigned them.
 */
import mongoose from 'mongoose';
import Task from '@/models/taskModel';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Notification from '@/models/notificationModel';
import { notificationOwnerType } from '@/lib/ownerType';
import { notifyAccount } from './businessNotify';
import { ValidationError, NotFoundError, AuthorizationError, ConflictError } from '@/lib/errors';
import { OPEN_LEAD_STATUSES, currentLeadStatus, expandLeadStatusFilter } from '@/lib/leadStages';

const IST = 330 * 60 * 1000;
const name = (a) => a?.profile?.companyName || a?.name || a?.email || 'someone';

/** Start and end (exclusive) of the IST day containing `now`. */
export function istDay(now = new Date()) {
  const d = new Date(now.getTime() + IST);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST);
  return { start, end: new Date(start.getTime() + 24 * 3600 * 1000) };
}

async function networkOf(distributorId) {
  if (!distributorId) return null;
  const d = await Account.findById(distributorId).select('superDistributorId').lean();
  return d?.superDistributorId || null;
}

// ─── Follow-ups (from leads) ──────────────────────────────────────────────────

/**
 * Keeps a lead's follow-up task in step with the lead. Call after the lead is saved.
 * `activity`: something was just logged on the lead, which completes the open follow-up.
 * Never throws: a lead update must not fail because of its task.
 */
export async function syncLeadFollowUp(lead, { actor = null, activity = false, now = new Date() } = {}) {
  try {
    const open = await Task.findOne({ type: 'follow_up', relatedType: 'Lead', relatedId: lead._id, status: 'open' });
    const leadOpen = OPEN_LEAD_STATUSES.includes(currentLeadStatus(lead.status));
    const due = leadOpen && lead.nextFollowUpDate ? new Date(lead.nextFollowUpDate) : null;
    const by = actor ? { byId: actor._id, byName: actor.name || actor.email } : { byName: 'ScratchX' };

    let current = open;
    let justCompletedDue = null;
    if (current && activity) {
      Object.assign(current, { status: 'done', completedAt: now, completedBy: actor?._id || null, onTime: now <= current.dueAt });
      current.history.push({ event: 'completed', detail: 'Activity logged on the lead', ...by, at: now });
      await current.save();
      justCompletedDue = current.dueAt.getTime();
      current = null;
    }
    if (!due) {
      if (current) {
        current.status = 'cancelled';
        current.history.push({ event: 'cancelled', detail: leadOpen ? 'Follow-up date removed' : 'Lead closed', ...by, at: now });
        await current.save();
      }
      return null;
    }
    if (current) {
      if (current.dueAt.getTime() !== due.getTime()) {
        current.dueAt = due;
        current.history.push({ event: 'rescheduled', detail: due.toISOString(), ...by, at: now });
        await current.save();
      }
      return current;
    }
    // After logging activity, the next follow-up is the lead's date only if it is still ahead
    // and isn't the one just completed.
    if (activity && (due <= now || due.getTime() === justCompletedDue)) return null;
    const assigneeId = lead.assignedTo?._id || lead.assignedTo || lead.distributorId?._id || lead.distributorId;
    const assignee = await Account.findById(assigneeId).select('role').lean();
    if (!assignee) return null;
    const distributorId = lead.distributorId?._id || lead.distributorId;
    return Task.create({
      type: 'follow_up',
      title: `Follow up: ${lead.businessName}`,
      assignedTo: assigneeId,
      assignedToRole: assignee.role,
      assignedBy: actor?._id || null,
      assignedByRole: actor?.role || null,
      distributorId,
      superDistributorId: await networkOf(distributorId),
      relatedType: 'Lead',
      relatedId: lead._id,
      relatedLabel: lead.businessName,
      dueAt: due,
      history: [{ event: 'created', detail: 'From the lead’s follow-up date', ...by, at: now }],
    });
  } catch (error) {
    console.error('[taskService] follow-up sync failed:', error);
    return null;
  }
}

/** A lead was reassigned: its open follow-up moves to the new person. Never throws. */
export async function reassignLeadFollowUp(lead) {
  try {
    const assigneeId = lead.assignedTo?._id || lead.assignedTo || lead.distributorId?._id || lead.distributorId;
    const assignee = await Account.findById(assigneeId).select('role').lean();
    if (!assignee) return;
    const distributorId = lead.distributorId?._id || lead.distributorId;
    await Task.updateMany(
      { type: 'follow_up', relatedType: 'Lead', relatedId: lead._id, status: 'open' },
      { $set: { assignedTo: assigneeId, assignedToRole: assignee.role, distributorId, superDistributorId: await networkOf(distributorId) } }
    );
  } catch (error) {
    console.error('[taskService] follow-up reassign failed:', error);
  }
}

// ─── Activities ───────────────────────────────────────────────────────────────

function parseDue(value) {
  const due = value ? new Date(value) : null;
  if (!due || Number.isNaN(due.getTime())) throw new ValidationError('Pick a due date.');
  return due;
}

/** Who `actor` may assign a task to, and the network fields that go with it. */
async function resolveAssignee(actor, assignedToId) {
  const me = await Account.findById(actor._id).select('role status parentId superDistributorId name email').lean();
  if (!me || me.status !== 'active') throw new AuthorizationError('Your account is not active');
  const targetId = assignedToId || me._id;
  if (!mongoose.isValidObjectId(targetId)) throw new ValidationError('Choose who the task is for.');
  const target = await Account.findById(targetId).select('role status parentId superDistributorId name email profile.companyName').lean();
  if (!target || target.status !== 'active') throw new ValidationError('That person isn’t active.');

  if (me.role === 'Super_Distributor') {
    if (target.role !== 'Distributor' || String(target.parentId) !== String(me._id)) {
      throw new ValidationError('Assign tasks to one of your distributors; they can hand it to a Sales Executive.');
    }
    return { me, target, distributorId: target._id, superDistributorId: me._id };
  }
  if (me.role === 'Distributor') {
    const ownExecutive = target.role === 'Sales_Executive' && String(target.parentId) === String(me._id);
    if (String(target._id) !== String(me._id) && !ownExecutive) throw new ValidationError('Assign tasks to yourself or one of your Sales Executives.');
    return { me, target, distributorId: me._id, superDistributorId: me.superDistributorId || null };
  }
  if (me.role === 'Sales_Executive') {
    if (String(target._id) !== String(me._id)) throw new ValidationError('Sales Executives add tasks for themselves.');
    return { me, target, distributorId: me.parentId, superDistributorId: me.superDistributorId || null };
  }
  throw new AuthorizationError('Your role has no tasks');
}

export async function createTask(actor, { assignedTo, title, notes, dueAt, retailerId, kind }, { now = new Date() } = {}) {
  // A task about a retailer (e.g. a Super Distributor's renewal follow-up) goes to that
  // retailer's distributor unless the caller names someone else in the same network.
  let retailer = null;
  if (retailerId) {
    if (!mongoose.isValidObjectId(retailerId)) throw new ValidationError('Unknown retailer');
    retailer = await Account.findOne({ _id: retailerId, role: 'Merchant' }).select('name email parentId profile.storeName businessInfo.businessName').lean();
    if (!retailer) throw new NotFoundError('Retailer not found');
  }
  const cleanTitle = String(title || '').trim() || (retailer ? `${kind === 'renewal' ? 'Renewal' : 'Follow up'}: ${retailer.profile?.storeName || retailer.businessInfo?.businessName || retailer.name}` : '');
  if (!cleanTitle) throw new ValidationError('Give the task a title.');
  const due = parseDue(dueAt);
  const { me, target, distributorId, superDistributorId } = await resolveAssignee(actor, assignedTo || (retailer && actor.role === 'Super_Distributor' ? retailer.parentId : undefined));
  if (retailer && String(retailer.parentId) !== String(distributorId)) throw new NotFoundError('Retailer not found');
  const task = await Task.create({
    type: retailer && kind === 'renewal' ? 'renewal' : 'activity',
    title: cleanTitle.slice(0, 200),
    notes: notes ? String(notes).trim().slice(0, 2000) : null,
    assignedTo: target._id,
    assignedToRole: target.role,
    assignedBy: me._id,
    assignedByRole: me.role,
    distributorId,
    superDistributorId,
    ...(retailer ? { relatedType: 'Account', relatedId: retailer._id, relatedLabel: cleanTitle.replace(/^(Renewal|Follow up): /, '') } : {}),
    dueAt: due,
    history: [{ event: 'created', detail: String(target._id) === String(me._id) ? null : `For ${name(target)}`, byId: me._id, byName: me.name || me.email, at: now }],
  });
  if (String(target._id) !== String(me._id)) await notifyAssigned(task, target, me);
  return task;
}

/** Tells the assignee about a new or handed-on task (`by` null = made by ScratchX). Never throws. */
export async function notifyAssigned(task, target, by) {
  return notifyAccount(target, {
    type: 'task_assigned',
    title: 'New task for you',
    message: `${by ? name(by) : 'ScratchX'}: ${task.title}`,
    actionUrl: '/tasks',
    actionText: 'Open tasks',
    metadata: { taskId: String(task._id) },
  });
}

async function loadTask(id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Task not found');
  const task = await Task.findById(id);
  if (!task) throw new NotFoundError('Task not found');
  return task;
}

/** Only the assignee completes their task. */
export async function completeTask(actor, id, { outcome } = {}, { now = new Date() } = {}) {
  const task = await loadTask(id);
  if (String(task.assignedTo) !== String(actor._id)) throw new NotFoundError('Task not found');
  if (task.status !== 'open') throw new ConflictError('This task is already closed.');
  if (task.type === 'follow_up') throw new ConflictError('A follow-up closes when you log activity on its lead.');
  Object.assign(task, {
    status: 'done',
    completedAt: now,
    completedBy: actor._id,
    onTime: now <= task.dueAt,
    outcome: outcome ? String(outcome).trim().slice(0, 2000) : null,
  });
  task.history.push({ event: 'completed', detail: task.outcome, byId: actor._id, byName: actor.name || actor.email, at: now });
  await task.save();
  return task;
}

/** Whoever assigned a task can cancel it (follow-ups follow their lead instead). */
export async function cancelTask(actor, id, { now = new Date() } = {}) {
  const task = await loadTask(id);
  if (task.type === 'follow_up') throw new ConflictError('A follow-up closes when you log activity on its lead.');
  if (String(task.assignedBy) !== String(actor._id)) {
    if (String(task.assignedTo) === String(actor._id)) throw new AuthorizationError('Only whoever assigned this task can cancel it.');
    throw new NotFoundError('Task not found');
  }
  if (task.status !== 'open') throw new ConflictError('This task is already closed.');
  task.status = 'cancelled';
  task.history.push({ event: 'cancelled', byId: actor._id, byName: actor.name || actor.email, at: now });
  await task.save();
  return task;
}

/** A Distributor hands a task it was given to one of its active Sales Executives. */
export async function delegateTask(actor, id, salesExecutiveId, { now = new Date() } = {}) {
  if (actor.role !== 'Distributor') throw new AuthorizationError('Only a distributor hands tasks on.');
  const task = await loadTask(id);
  if (String(task.assignedTo) !== String(actor._id)) throw new NotFoundError('Task not found');
  if (task.status !== 'open') throw new ConflictError('This task is already closed.');
  if (task.type === 'follow_up') throw new ConflictError('To hand on a follow-up, assign its lead to the Sales Executive.');
  if (!mongoose.isValidObjectId(salesExecutiveId)) throw new ValidationError('Choose a Sales Executive.');
  const executive = await Account.findOne({ _id: salesExecutiveId, role: 'Sales_Executive', parentId: actor._id, status: 'active' })
    .select('name email role')
    .lean();
  if (!executive) throw new ValidationError('That Sales Executive isn’t one of yours, or isn’t active.');
  task.assignedTo = executive._id;
  task.assignedToRole = 'Sales_Executive';
  task.history.push({ event: 'delegated', detail: `Handed to ${name(executive)}`, byId: actor._id, byName: actor.name || actor.email, at: now });
  await task.save();
  await notifyAssigned(task, { ...executive, role: 'Sales_Executive' }, actor);
  return task;
}

// ─── Lists and stats ──────────────────────────────────────────────────────────

/**
 * view: mine (assigned to me) | team (a Distributor: theirs and their Sales Executives') |
 * network (a Super Distributor: their whole network).
 * bucket: overdue | today | upcoming | done.
 */
export async function listTasks(actor, { view = 'mine', bucket = 'today', page = 1, limit = 50, now = new Date() } = {}) {
  const me = new mongoose.Types.ObjectId(String(actor._id));
  let base;
  if (view === 'mine') base = { assignedTo: me };
  else if (view === 'team' && actor.role === 'Distributor') base = { distributorId: me };
  else if (view === 'network' && actor.role === 'Super_Distributor') base = { superDistributorId: me };
  else throw new ValidationError('Unknown view');

  const { end } = istDay(now);
  const BUCKETS = {
    overdue: { status: 'open', dueAt: { $lt: now } },
    today: { status: 'open', dueAt: { $gte: now, $lt: end } },
    upcoming: { status: 'open', dueAt: { $gte: end } },
    done: { status: { $in: ['done', 'cancelled'] } },
  };
  if (!BUCKETS[bucket]) throw new ValidationError('Unknown bucket');
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
  const query = { ...base, ...BUCKETS[bucket] };
  const [tasks, total, counts] = await Promise.all([
    Task.find(query)
      .sort(bucket === 'done' ? { updatedAt: -1 } : { dueAt: 1 })
      .skip((p - 1) * l)
      .limit(l)
      .populate('assignedTo', 'name email role profile.companyName')
      .populate('assignedBy', 'name email role profile.companyName')
      .lean(),
    Task.countDocuments(query),
    Promise.all(Object.entries(BUCKETS).map(async ([k, f]) => [k, await Task.countDocuments({ ...base, ...f })])),
  ]);
  return { total, page: p, limit: l, counts: Object.fromEntries(counts), tasks };
}

/** Completed tasks since `since` and how many were on time; open tasks now overdue. */
export async function taskStats(filter, { since, now = new Date() } = {}) {
  const [done, onTime, overdue] = await Promise.all([
    Task.countDocuments({ ...filter, status: 'done', ...(since ? { completedAt: { $gte: since } } : {}) }),
    Task.countDocuments({ ...filter, status: 'done', onTime: true, ...(since ? { completedAt: { $gte: since } } : {}) }),
    Task.countDocuments({ ...filter, status: 'open', dueAt: { $lt: now } }),
  ]);
  return { done, onTime, onTimeRate: done ? Math.round((onTime / done) * 1000) / 10 : null, overdue };
}

// ─── The daily sweep (app/api/cron/network-daily) ─────────────────────────────

/**
 * Brings follow-up tasks in line with leads changed outside the lead routes (or before this
 * existed): open leads with a follow-up date get a task; tasks whose lead closed are cancelled.
 */
export async function sweepFollowUpTasks({ now = new Date() } = {}) {
  let created = 0;
  let cancelled = 0;
  const openStatuses = expandLeadStatusFilter(['open']);
  const leads = await Lead.find({ status: { $in: openStatuses }, nextFollowUpDate: { $ne: null } })
    .select('_id businessName status nextFollowUpDate assignedTo distributorId')
    .lean();
  const withTask = new Set(
    (await Task.find({ type: 'follow_up', status: 'open', relatedId: { $in: leads.map((l) => l._id) } }).select('relatedId').lean()).map((t) => String(t.relatedId))
  );
  for (const lead of leads) {
    if (withTask.has(String(lead._id))) continue;
    if (await syncLeadFollowUp(lead, { now })) created += 1;
  }
  const openTasks = await Task.find({ type: 'follow_up', status: 'open', relatedType: 'Lead' }).select('relatedId').lean();
  const liveLeads = new Set(
    (await Lead.find({ _id: { $in: openTasks.map((t) => t.relatedId) }, status: { $in: openStatuses }, nextFollowUpDate: { $ne: null } }).select('_id').lean()).map(
      (l) => String(l._id)
    )
  );
  const stale = openTasks.filter((t) => !liveLeads.has(String(t.relatedId))).map((t) => t._id);
  if (stale.length) {
    const res = await Task.updateMany(
      { _id: { $in: stale }, status: 'open' },
      { $set: { status: 'cancelled' }, $push: { history: { event: 'cancelled', detail: 'Lead closed or follow-up removed', byName: 'ScratchX', at: now } } }
    );
    cancelled = res.modifiedCount ?? 0;
  }
  return { created, cancelled };
}

/**
 * One in-app reminder per person per IST day: how many of their open tasks are overdue and
 * how many are due today. Safe to re-run the same day (it checks for today's reminder).
 */
export async function sendTaskReminders({ now = new Date() } = {}) {
  const { start, end } = istDay(now);
  const rows = await Task.aggregate([
    { $match: { status: 'open', dueAt: { $lt: end } } },
    {
      $group: {
        _id: '$assignedTo',
        role: { $first: '$assignedToRole' },
        overdue: { $sum: { $cond: [{ $lt: ['$dueAt', now] }, 1, 0] } },
        dueToday: { $sum: { $cond: [{ $gte: ['$dueAt', now] }, 1, 0] } },
      },
    },
  ]);
  let sent = 0;
  for (const r of rows) {
    const ownerType = notificationOwnerType(r.role);
    const already = await Notification.exists({ ownerId: r._id, ownerType, type: 'task_reminder', createdAt: { $gte: start } });
    if (already) continue;
    const parts = [];
    if (r.overdue) parts.push(`${r.overdue} overdue`);
    if (r.dueToday) parts.push(`${r.dueToday} due today`);
    try {
      await Notification.create({
        ownerId: r._id,
        ownerType,
        type: 'task_reminder',
        title: r.overdue ? 'You have overdue tasks' : 'Tasks due today',
        message: `Tasks and follow-ups: ${parts.join(', ')}.`,
        severity: r.overdue ? 'medium' : 'info',
        actionUrl: '/tasks',
        actionText: 'Open tasks',
      });
      sent += 1;
    } catch (error) {
      console.error('[taskService] reminder failed:', error);
    }
  }
  await Task.updateMany({ status: 'open', dueAt: { $lt: end } }, { $set: { remindedAt: now } });
  return { people: rows.length, sent };
}
