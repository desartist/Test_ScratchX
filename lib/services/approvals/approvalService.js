/**
 * The central approval system. A Super Distributor or Distributor asks; Super_Admin decides;
 * approving runs the change exactly once, all-or-nothing.
 *
 * Routing:
 *  - A Distributor inside a Super Distributor's network: submitted -> that Super Distributor
 *    reviews (forward with a recommendation, or return for changes) -> under_review -> Super_Admin.
 *  - A Super Distributor, or a Distributor with none: straight to under_review.
 *  - Super_Admin may also decide a request that is still waiting for its reviewer.
 *
 * Every transition is in TRANSITIONS below (anything else is refused), is written to the
 * request's history and the audit log, and notifies the people involved.
 */
import mongoose from 'mongoose';
import ApprovalRequest from '@/models/approvalRequestModel';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, NotFoundError, ConflictError, AuthorizationError } from '@/lib/errors';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { notificationOwnerType } from '@/lib/ownerType';
import { getNetworkScope } from '@/lib/services/network/scope';
import { invalidateNetworkMetrics } from '@/lib/services/network/metrics';
import { EXECUTORS, APPROVAL_TYPES } from './executors';
import { runInTransaction } from './transaction';
import { withUniqueRequestNumber } from './requestNumber';

/**
 * action -> { from: statuses it may start from, to, who }.
 * who: 'requester' | 'reviewer' (the reviewing Super Distributor) | 'admin' (Super_Admin).
 * submit's `to` depends on routing (submitted with a reviewer, under_review without).
 */
export const TRANSITIONS = {
  submit: { from: ['draft', 'changes_required'], to: null, who: 'requester' },
  forward: { from: ['submitted'], to: 'under_review', who: 'reviewer' },
  return: { from: ['submitted'], to: 'changes_required', who: 'reviewer' },
  approve: { from: ['submitted', 'under_review'], to: 'approved', who: 'admin' },
  reject: { from: ['submitted', 'under_review'], to: 'rejected', who: 'admin' },
  request_changes: { from: ['submitted', 'under_review'], to: 'changes_required', who: 'admin' },
  cancel: { from: ['draft', 'submitted', 'under_review', 'changes_required'], to: 'cancelled', who: 'requester' },
  retry: { from: ['approved'], to: 'executed', who: 'admin' },
};

const NOTE_REQUIRED = new Set(['return', 'reject', 'request_changes']);
const EDITABLE = ['draft', 'changes_required'];
const actorName = (a) => a?.name || a?.email || a?.role;

// ─── Loading and visibility ───────────────────────────────────────────────────

async function loadRequest(id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Request not found');
  const request = await ApprovalRequest.findById(id);
  if (!request) throw new NotFoundError('Request not found');
  return request;
}

function relation(account, request) {
  const me = String(account._id);
  return {
    isAdmin: account.role === 'Super_Admin',
    isRequester: String(request.requesterId) === me,
    isReviewer: !!request.reviewerId && String(request.reviewerId) === me,
    isNetworkOwner: account.role === 'Super_Distributor' && String(request.networkSuperDistributorId || '') === me,
  };
}

/** A request the account may see, or 404 (never 403, so ids can't be probed). */
export async function getRequestFor(account, id) {
  const request = await loadRequest(id);
  const r = relation(account, request);
  if (!r.isAdmin && !r.isRequester && !r.isReviewer && !r.isNetworkOwner) throw new NotFoundError('Request not found');
  return request;
}

// ─── Creating and editing ─────────────────────────────────────────────────────

function executorFor(type, role) {
  const executor = EXECUTORS[type];
  if (!executor) throw new ValidationError(`Unknown request type. Use one of: ${APPROVAL_TYPES.join(', ')}`);
  if (!executor.requesterRoles.includes(role)) throw new AuthorizationError('Your role cannot raise this request');
  return executor;
}

function cleanDocuments(documents) {
  if (documents === undefined) return undefined;
  if (!Array.isArray(documents)) throw new ValidationError('documents must be a list');
  return documents.slice(0, 20).map((d) => {
    const url = String(d?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new ValidationError('Each document needs an http(s) link.');
    return { url, name: d?.name ? String(d.name).slice(0, 200) : null, type: d?.type ? String(d.type).slice(0, 60) : null, status: 'pending' };
  });
}

/** Re-reads the requester and validates the payload against their current network. */
async function validateFor(account, type, payload) {
  const requester = await Account.findById(account._id).select('name email role status superDistributorId').lean();
  if (!requester || requester.status !== 'active') throw new AuthorizationError('Your account is not active');
  const executor = executorFor(type, requester.role);
  const scope = await getNetworkScope(requester);
  const checked = await executor.validate(payload || {}, { scope, requester });
  return { requester, checked };
}

/** Creates a draft, or submits straight away with { submit: true }. */
export async function createRequest(account, { type, payload, reason, documents, submit = false }, { request: httpRequest } = {}) {
  const { requester, checked } = await validateFor(account, type, payload);
  const networkSuperDistributorId =
    requester.role === 'Super_Distributor' ? requester._id : requester.superDistributorId || null;
  const reviewerId = requester.role === 'Distributor' ? requester.superDistributorId || null : null;

  const doc = await withUniqueRequestNumber((requestNumber) =>
    ApprovalRequest.create({
      requestNumber,
      type,
      status: 'draft',
      requesterId: requester._id,
      requesterRole: requester.role,
      requesterName: actorName(requester),
      networkSuperDistributorId,
      reviewerId,
      subjectType: checked.subjectType,
      subjectId: checked.subjectId || null,
      subjectLabel: checked.subjectLabel || null,
      payload: checked.payload,
      snapshot: checked.snapshot ?? null,
      reason: reason ? String(reason).trim().slice(0, 2000) : null,
      documents: cleanDocuments(documents) || [],
      history: [{ action: 'create', from: null, to: 'draft', byId: requester._id, byName: actorName(requester), byRole: requester.role }],
    })
  );
  await audit(requester, doc, 'create', null, 'draft', null, httpRequest);
  if (submit) return transition(account, doc._id, 'submit', {}, { request: httpRequest });
  return doc;
}

/** The requester changes a draft (or a request sent back for changes). */
export async function updateRequest(account, id, { payload, reason, documents }, { request: httpRequest } = {}) {
  const request = await getRequestFor(account, id);
  if (!relation(account, request).isRequester) throw new NotFoundError('Request not found');
  if (!EDITABLE.includes(request.status)) throw new ConflictError('Only drafts and requests sent back for changes can be edited.');
  if (payload !== undefined) {
    const { checked } = await validateFor(account, request.type, payload);
    Object.assign(request, {
      payload: checked.payload,
      subjectType: checked.subjectType,
      subjectId: checked.subjectId || null,
      subjectLabel: checked.subjectLabel || null,
      snapshot: checked.snapshot ?? null,
    });
    request.markModified('payload');
    request.markModified('snapshot');
  }
  if (reason !== undefined) request.reason = reason ? String(reason).trim().slice(0, 2000) : null;
  const docs = cleanDocuments(documents);
  if (docs) request.documents = docs;
  await request.save();
  await audit(account, request, 'edit', request.status, request.status, null, httpRequest);
  return request;
}

// ─── Transitions ──────────────────────────────────────────────────────────────

function assertMayAct(account, request, action) {
  const rule = TRANSITIONS[action];
  if (!rule) throw new ValidationError(`Unknown action "${action}"`);
  const r = relation(account, request);
  const allowed =
    (rule.who === 'requester' && r.isRequester) || (rule.who === 'reviewer' && r.isReviewer) || (rule.who === 'admin' && r.isAdmin);
  if (!allowed) {
    // Someone who can see the request but may not do this gets a clear 403.
    if (r.isAdmin || r.isRequester || r.isReviewer || r.isNetworkOwner) throw new AuthorizationError('You cannot do this on this request');
    throw new NotFoundError('Request not found');
  }
  if (!rule.from.includes(request.status)) {
    throw new ConflictError(`This request is ${request.status.replace('_', ' ')}, so that can't be done now.`);
  }
  if (action === 'retry' && !request.executionError) throw new ConflictError('This request has not failed, so there is nothing to retry.');
}

/**
 * Moves a request along. Returns the updated request.
 * extras: { note, recommendation ('approve' | 'reject', for forward) }
 */
export async function transition(account, id, action, { note, recommendation, policy = false } = {}, { request: httpRequest } = {}) {
  const actor = await Account.findById(account._id).select('name email role status').lean();
  if (!actor || actor.status !== 'active') throw new AuthorizationError('Your account is not active');
  const request = await getRequestFor(actor, id);
  assertMayAct(actor, request, action);

  const cleanNote = note ? String(note).trim().slice(0, 2000) : null;
  if (NOTE_REQUIRED.has(action) && !cleanNote) throw new ValidationError('Add a note explaining why.');
  if (action === 'forward' && !['approve', 'reject'].includes(recommendation)) {
    throw new ValidationError('Recommend approve or reject when forwarding.');
  }

  if (action === 'retry') return executeApproved(actor, request, httpRequest);

  let to = TRANSITIONS[action].to;
  const set = {};
  if (action === 'submit') {
    // Re-check against the requester's network as it is now.
    const { checked } = await validateFor(actor, request.type, request.payload);
    Object.assign(set, { payload: checked.payload, snapshot: checked.snapshot ?? null, subjectLabel: checked.subjectLabel || null });
    to = request.reviewerId ? 'submitted' : 'under_review';
    Object.assign(set, { reviewerRecommendation: null, reviewerNote: null, decisionNote: null });
  }
  if (action === 'forward') Object.assign(set, { reviewerRecommendation: recommendation, reviewerNote: cleanNote });
  if (['approve', 'reject', 'request_changes'].includes(action)) {
    Object.assign(set, { decisionNote: cleanNote, decidedBy: actor._id, decidedAt: new Date() });
  }
  // A rejection marked as against policy counts against the network's Compliance score (P1 step 11).
  if (action === 'reject') set.rejectedForPolicy = !!policy;
  if (action === 'return') set.reviewerNote = cleanNote;

  const from = request.status;
  const updated = await ApprovalRequest.findOneAndUpdate(
    { _id: request._id, status: from }, // nobody moved it meanwhile
    {
      $set: { ...set, status: to },
      $push: { history: { action, from, to, byId: actor._id, byName: actorName(actor), byRole: actor.role, note: cleanNote } },
    },
    { new: true }
  );
  if (!updated) throw new ConflictError('Someone else changed this request just now. Reload and try again.');

  await audit(actor, updated, action, from, to, cleanNote, httpRequest);
  await notify(updated, action, actor);
  if (action === 'approve') return executeApproved(actor, updated, httpRequest);
  return updated;
}

/**
 * Runs an approved request's change in one transaction. The status guard inside the
 * transaction means it can only ever execute once; on failure everything rolls back and
 * the request stays "approved" with executionError (Retry runs it again).
 */
async function executeApproved(actor, request, httpRequest) {
  const executor = EXECUTORS[request.type];
  const requester = await Account.findById(request.requesterId).select('_id role').lean();
  let result;
  try {
    if (!requester) throw new ConflictError('The account that raised this request no longer exists.');
    // The subject must still be inside the requester's network (even if they were suspended since).
    const requesterScope = await getNetworkScope(requester, { allowInactive: true });
    result = await runInTransaction(async (session) => {
      const outcome = await executor.execute(request.payload, {
        session,
        request,
        requesterScope,
        approverId: actor._id,
      });
      const done = await ApprovalRequest.updateOne(
        { _id: request._id, status: 'approved', executedAt: null },
        {
          $set: { status: 'executed', executedAt: new Date(), executionResult: outcome ?? null, executionError: null },
          $push: { history: { action: 'execute', from: 'approved', to: 'executed', byId: actor._id, byName: actorName(actor), byRole: actor.role } },
        },
        { session }
      );
      if (done.modifiedCount !== 1) throw new ConflictError('This request was already executed.');
      return outcome;
    });
  } catch (error) {
    const message = error?.message || 'The change could not be applied.';
    await ApprovalRequest.updateOne(
      { _id: request._id, status: 'approved' },
      {
        $set: { executionError: message },
        $push: { history: { action: 'execute_failed', from: 'approved', to: 'approved', byId: actor._id, byName: actorName(actor), byRole: actor.role, note: message } },
      }
    );
    const failed = await ApprovalRequest.findById(request._id);
    await audit(actor, failed, 'execute_failed', 'approved', 'approved', message, httpRequest);
    if (error?.statusCode && error.statusCode < 500) console.warn('[Approvals] execution refused:', message);
    else console.error('[Approvals] execution failed:', error);
    return failed;
  }

  const executed = await ApprovalRequest.findById(request._id);
  // A distributor that left a network changes two networks' numbers.
  invalidateNetworkMetrics();
  await audit(actor, executed, 'execute', 'approved', 'executed', null, httpRequest, result);
  await notify(executed, 'execute', actor);
  if (executor.after) {
    try {
      await executor.after(result, executed);
    } catch (error) {
      console.error(`[Approvals] after-step for ${executed.type} failed (the change itself is applied):`, error);
    }
  }
  return executed;
}

// ─── Lists ────────────────────────────────────────────────────────────────────

/**
 * box: 'mine' (raised by me) | 'review' (waiting for me as reviewer) | 'network' (all in my
 * Super Distributor network) | 'inbox' (Super_Admin: everything, default pending first).
 */
export async function listRequests(account, { box = 'mine', status, type, q, page = 1, limit = 25 } = {}) {
  const me = new mongoose.Types.ObjectId(String(account._id));
  const query = {};
  if (box === 'mine') query.requesterId = me;
  else if (box === 'review') Object.assign(query, { reviewerId: me, status: 'submitted' });
  else if (box === 'network') {
    if (account.role !== 'Super_Distributor') throw new AuthorizationError('Only Super Distributors have a network box');
    query.networkSuperDistributorId = me;
  } else if (box === 'inbox') {
    if (account.role !== 'Super_Admin') throw new AuthorizationError('Only ScratchX admins have the approvals inbox');
  } else throw new ValidationError('Unknown box');

  if (status) {
    if (status === 'pending') query.status = { $in: ['submitted', 'under_review'] };
    else if (status === 'failed') Object.assign(query, { status: 'approved', executionError: { $ne: null } });
    else query.status = status;
  }
  if (type) query.type = type;
  if (q) {
    const rx = new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ requestNumber: rx }, { subjectLabel: rx }, { requesterName: rx }];
  }
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const [total, requests] = await Promise.all([
    ApprovalRequest.countDocuments(query),
    ApprovalRequest.find(query).select('-history -snapshot').sort({ updatedAt: -1 }).skip((p - 1) * l).limit(l).lean(),
  ]);
  return { total, page: p, limit: l, requests };
}

/** Badge counts: what is waiting for this account. */
export async function pendingCounts(account) {
  if (account.role === 'Super_Admin') {
    const [pending, failed] = await Promise.all([
      ApprovalRequest.countDocuments({ status: { $in: ['submitted', 'under_review'] } }),
      ApprovalRequest.countDocuments({ status: 'approved', executionError: { $ne: null } }),
    ]);
    return { pending, failed, total: pending + failed };
  }
  const me = account._id;
  const [review, changes] = await Promise.all([
    ApprovalRequest.countDocuments({ reviewerId: me, status: 'submitted' }),
    ApprovalRequest.countDocuments({ requesterId: me, status: 'changes_required' }),
  ]);
  return { review, changesRequired: changes, total: review + changes };
}

export function approvalTypeLabels() {
  return Object.fromEntries(
    APPROVAL_TYPES.map((type) => [type, { label: EXECUTORS[type].label, requesterRoles: EXECUTORS[type].requesterRoles }])
  );
}

// ─── Audit and notifications ──────────────────────────────────────────────────

const ACTION_LABEL = {
  create: 'Created',
  submit: 'Submitted',
  forward: 'Forwarded',
  return: 'Returned for changes',
  approve: 'Approved',
  reject: 'Rejected',
  request_changes: 'Asked for changes on',
  cancel: 'Cancelled',
  edit: 'Edited',
  execute: 'Applied',
  execute_failed: 'Failed to apply',
};

function audit(actor, request, action, from, to, note, httpRequest, result) {
  return logAdminAction({
    account: actor,
    module: 'Approvals',
    action: `${ACTION_LABEL[action] || action} ${request.type} request`,
    request: httpRequest,
    targetType: 'ApprovalRequest',
    targetId: request._id,
    targetLabel: `${request.requestNumber}${request.subjectLabel ? ` · ${request.subjectLabel}` : ''}`,
    before: from ? { status: from } : null,
    after: { status: to, ...(result !== undefined ? { result } : {}) },
    reason: note,
  });
}

const NOTIFY = {
  submit: (r) => r.reviewerId && { to: [r.reviewerId], title: 'A request needs your review', message: `${r.requesterName} sent ${r.requestNumber}.` },
  forward: (r) => ({ to: [r.requesterId], title: 'Request forwarded to ScratchX', message: `${r.requestNumber} is with ScratchX for a decision.` }),
  return: (r) => ({ to: [r.requesterId], title: 'Changes needed on your request', message: `${r.requestNumber}: ${r.reviewerNote}` }),
  request_changes: (r) => ({ to: [r.requesterId, r.reviewerId].filter(Boolean), title: 'ScratchX asked for changes', message: `${r.requestNumber}: ${r.decisionNote}` }),
  reject: (r) => ({ to: [r.requesterId, r.reviewerId].filter(Boolean), title: 'Request rejected', message: `${r.requestNumber}: ${r.decisionNote}` }),
  execute: (r) => ({ to: [r.requesterId, r.reviewerId].filter(Boolean), title: 'Request approved and applied', message: `${r.requestNumber} (${r.subjectLabel || r.type}) is done.` }),
};

async function notify(request, action, actor) {
  const spec = NOTIFY[action]?.(request);
  if (!spec) return;
  try {
    const recipients = await Account.find({ _id: { $in: spec.to.filter((id) => String(id) !== String(actor._id)) } })
      .select('role')
      .lean();
    const docs = recipients
      .filter((a) => ['Super_Distributor', 'Distributor'].includes(a.role))
      .map((a) => ({
        ownerId: a._id,
        ownerType: notificationOwnerType(a.role),
        type: 'approval_update',
        title: spec.title,
        message: spec.message,
        actionUrl: `/requests?id=${request._id}`,
        severity: action === 'reject' ? 'medium' : 'info',
        read: false,
      }));
    if (docs.length) await Notification.insertMany(docs);
  } catch (error) {
    console.error('[Approvals] notification failed:', error);
  }
}
