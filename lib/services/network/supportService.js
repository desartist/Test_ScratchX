/**
 * Network support and escalation (docs/super-distributor.md, P1 step 6; spec KRA 14).
 *
 * Who raises: Merchants (unchanged, straight to ScratchX), Distributors, Sales Executives and
 * Super Distributors. A Distributor's or Sales Executive's ticket in a Super Distributor's
 * network starts at level "network"; everything else at "scratchx".
 *
 * Who sees what:
 *  - the requester: their own tickets (never internal notes);
 *  - a Distributor: also its Sales Executives' tickets ("team");
 *  - a Super Distributor: every ticket of their network ("network"), internal notes included.
 *    They reply, resolve at network level, escalate to ScratchX (retailer, technical or
 *    financial) or ask ScratchX to change the priority;
 *  - Super_Admin: everything (app/api/admin/support-tickets), and decides priority requests.
 * Every action is recorded in the ticket's history, audited by the route, and notifies.
 */
import mongoose from 'mongoose';
import SupportTicket, { ESCALATION_TYPES, TICKET_PRIORITIES } from '@/models/supportTicketModel';
import Account from '@/models/accountModel';
import { ValidationError, NotFoundError, AuthorizationError, ConflictError } from '@/lib/errors';
import { notifyAccount } from './businessNotify';

export const TICKET_CATEGORIES = ['Payment', 'QR', 'Campaign', 'Scratch', 'Subscription', 'Account', 'Technical', 'Other'];
const RAISER_ROLES = ['Merchant', 'Distributor', 'Sales_Executive', 'Super_Distributor'];
const CLOSED = ['Resolved', 'Closed'];
const HOUR = 3600 * 1000;
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const nameOf = (a) => a?.name || a?.email || 'someone';

function by(actor) {
  return { byId: actor._id, byName: nameOf(actor), byRole: actor.role };
}

function notify(ownerId, role, title, message, ticketId) {
  if (!ownerId) return null;
  return notifyAccount({ _id: ownerId, role }, {
    type: 'support_update',
    title,
    message,
    actionUrl: role === 'Merchant' ? '/support' : `/tickets?id=${ticketId}`,
    actionText: 'Open ticket',
    metadata: { ticketId: String(ticketId) },
  });
}

// ─── Raise ────────────────────────────────────────────────────────────────────

export async function createTicket(actor, { subject, description, category, priority } = {}, { now = new Date() } = {}) {
  if (!RAISER_ROLES.includes(actor.role)) throw new AuthorizationError('Your role can’t raise tickets');
  const cleanSubject = String(subject || '').trim();
  const cleanDescription = String(description || '').trim();
  if (!cleanSubject || !cleanDescription) throw new ValidationError('Add a subject and describe the problem.');
  if (category && !TICKET_CATEGORIES.includes(category)) throw new ValidationError('Unknown category');
  if (priority && !TICKET_PRIORITIES.includes(priority)) throw new ValidationError('Unknown priority');

  const me = await Account.findById(actor._id).select('role parentId superDistributorId name email').lean();
  let distributorId = null;
  let networkSuperDistributorId = null;
  if (me.role === 'Distributor') {
    distributorId = me._id;
    networkSuperDistributorId = me.superDistributorId || null;
  } else if (me.role === 'Sales_Executive') {
    distributorId = me.parentId || null;
    const d = distributorId ? await Account.findById(distributorId).select('superDistributorId').lean() : null;
    networkSuperDistributorId = d?.superDistributorId || null;
  } else if (me.role === 'Super_Distributor') {
    networkSuperDistributorId = me._id;
  }
  // A Distributor's or Sales Executive's ticket goes to their Super Distributor first.
  const level = ['Distributor', 'Sales_Executive'].includes(me.role) && networkSuperDistributorId ? 'network' : 'scratchx';

  const ticket = await SupportTicket.create({
    requesterId: me._id,
    requesterRole: me.role,
    subject: cleanSubject.slice(0, 200),
    description: cleanDescription.slice(0, 5000),
    category: category || 'Other',
    priority: priority || 'Medium',
    status: 'Open',
    distributorId,
    networkSuperDistributorId,
    level,
    history: [{ action: 'created', ...by(me), note: level === 'network' ? 'With the Super Distributor' : 'With ScratchX', at: now }],
  });
  if (level === 'network') {
    await notify(networkSuperDistributorId, 'Super_Distributor', 'New support ticket in your network', `${nameOf(me)}: ${ticket.subject}`, ticket._id);
  }
  return ticket;
}

// ─── Read ─────────────────────────────────────────────────────────────────────

/** The query for what `actor` may see in `view` (mine | team | network). */
function visibility(actor, view) {
  const me = oid(actor._id);
  if (view === 'mine') return { requesterId: me };
  if (view === 'team' && actor.role === 'Distributor') return { distributorId: me };
  if (view === 'network' && actor.role === 'Super_Distributor') return { networkSuperDistributorId: me, requesterId: { $ne: me } };
  throw new ValidationError('Unknown view');
}

function canSee(actor, ticket) {
  const me = String(actor._id);
  if (String(ticket.requesterId?._id || ticket.requesterId) === me) return 'requester';
  if (actor.role === 'Distributor' && String(ticket.distributorId) === me) return 'distributor';
  if (actor.role === 'Super_Distributor' && String(ticket.networkSuperDistributorId) === me) return 'network';
  return null;
}

/** Internal notes are for the Super Distributor and ScratchX only. */
function forViewer(ticket, relation) {
  const t = ticket.toObject ? ticket.toObject() : ticket;
  const replies = relation === 'network' ? t.replies : (t.replies || []).filter((r) => !r.isInternalNote);
  const priorityRequest = relation === 'network' ? t.priorityChangeRequested : undefined;
  return { ...t, replies, priorityChangeRequested: priorityRequest, viewer: relation };
}

export async function listTickets(actor, { view = 'mine', status = 'open', level, page = 1, limit = 20 } = {}) {
  const base = visibility(actor, view);
  const STATUS = {
    open: { status: { $nin: CLOSED } },
    closed: { status: { $in: CLOSED } },
    all: {},
  };
  if (!STATUS[status]) throw new ValidationError('Unknown status filter');
  const levelQ = level && ['network', 'scratchx'].includes(level) ? { level } : {};
  const query = { ...base, ...STATUS[status], ...levelQ };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const [tickets, total, open, closed, escalatedOpen, pendingAtNetwork] = await Promise.all([
    SupportTicket.find(query)
      .select('-replies -history')
      .populate('requesterId', 'name email role profile.companyName')
      .sort({ updatedAt: -1 })
      .skip((p - 1) * l)
      .limit(l)
      .lean(),
    SupportTicket.countDocuments(query),
    SupportTicket.countDocuments({ ...base, ...STATUS.open }),
    SupportTicket.countDocuments({ ...base, ...STATUS.closed }),
    SupportTicket.countDocuments({ ...base, ...STATUS.open, level: 'scratchx', escalatedAt: { $ne: null } }),
    SupportTicket.countDocuments({ ...base, ...STATUS.open, level: 'network' }),
  ]);
  return {
    total,
    page: p,
    limit: l,
    counts: { open, closed, escalatedOpen, pendingAtNetwork },
    tickets: tickets.map((t) => ({ ...t, priorityChangeRequested: view === 'network' ? t.priorityChangeRequested : undefined })),
  };
}

export async function getTicket(actor, id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Ticket not found');
  const ticket = await SupportTicket.findById(id).populate('requesterId', 'name email role profile.companyName').lean();
  const relation = ticket && canSee(actor, ticket);
  if (!relation) throw new NotFoundError('Ticket not found');
  return forViewer(ticket, relation);
}

// ─── Act ──────────────────────────────────────────────────────────────────────

/**
 * action: reply | resolve | escalate | request_priority | reopen
 *  reply: anyone who can see it (internal notes: the Super Distributor only)
 *  resolve: the Super Distributor while it is at network level; the requester may also
 *           close their own ticket ("Resolved" by them)
 *  escalate: the Super Distributor while at network level, with escalationType
 *  request_priority: the Super Distributor, any open ticket of their network
 *  reopen: the requester or the Super Distributor, within 14 days of resolution
 */
export async function actOnTicket(actor, id, action, body = {}, { now = new Date() } = {}) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Ticket not found');
  const ticket = await SupportTicket.findById(id);
  const relation = ticket && canSee(actor, ticket);
  if (!relation) throw new NotFoundError('Ticket not found');
  const isSd = relation === 'network';
  const isOpen = !CLOSED.includes(ticket.status);
  const requesterRole = ticket.requesterRole;
  let summary;

  if (action === 'reply') {
    const message = String(body.message || '').trim();
    if (!message) throw new ValidationError('Write a message.');
    if (!isOpen) throw new ConflictError('This ticket is closed. Reopen it to reply.');
    const internal = !!body.isInternalNote && isSd;
    ticket.replies.push({ authorId: actor._id, authorName: nameOf(actor), authorRole: actor.role, message: message.slice(0, 5000), isInternalNote: internal });
    ticket.history.push({ action: 'replied', ...by(actor), note: internal ? 'Internal note' : null, at: now });
    if (relation === 'requester' && ticket.status === 'Waiting') ticket.status = 'Open';
    if (relation !== 'requester' && ticket.status === 'Open') ticket.status = 'In Progress';
    summary = internal ? 'Added an internal note to a ticket' : 'Replied to a ticket';
    await ticket.save();
    if (!internal) {
      if (relation !== 'requester') await notify(ticket.requesterId, requesterRole, 'Reply on your ticket', `${nameOf(actor)}: ${message}`, ticket._id);
      else if (ticket.level === 'network') await notify(ticket.networkSuperDistributorId, 'Super_Distributor', 'Reply on a network ticket', `${nameOf(actor)}: ${message}`, ticket._id);
    }
    return { ticket: forViewer(ticket, relation), summary };
  }

  if (action === 'resolve') {
    if (!isOpen) throw new ConflictError('This ticket is already closed.');
    if (isSd && ticket.level !== 'network') throw new ConflictError('ScratchX has this ticket now; they resolve it.');
    if (!isSd && relation !== 'requester') throw new AuthorizationError('Only the Super Distributor or the person who raised it can resolve this ticket.');
    const note = String(body.note || '').trim();
    Object.assign(ticket, { status: 'Resolved', resolvedAt: now, resolvedBy: actor._id, resolvedByRole: actor.role });
    if (note) ticket.replies.push({ authorId: actor._id, authorName: nameOf(actor), authorRole: actor.role, message: note.slice(0, 5000) });
    ticket.history.push({ action: 'resolved', ...by(actor), note: note || null, at: now });
    await ticket.save();
    if (isSd) await notify(ticket.requesterId, requesterRole, 'Your ticket is resolved', `${ticket.subject}${note ? `: ${note}` : ''}`, ticket._id);
    return { ticket: forViewer(ticket, relation), summary: 'Resolved a ticket' };
  }

  if (action === 'escalate') {
    if (!isSd) throw new AuthorizationError('Only the Super Distributor escalates network tickets.');
    if (!isOpen) throw new ConflictError('This ticket is closed.');
    if (ticket.level !== 'network') throw new ConflictError('This ticket is already with ScratchX.');
    if (!ESCALATION_TYPES.includes(body.escalationType)) throw new ValidationError('Say whether it is a retailer, technical or financial issue.');
    const note = String(body.note || '').trim();
    if (!note) throw new ValidationError('Tell ScratchX what has been tried and what is needed.');
    Object.assign(ticket, { level: 'scratchx', escalationType: body.escalationType, escalatedAt: now, escalatedBy: actor._id, status: 'Open' });
    ticket.replies.push({ authorId: actor._id, authorName: nameOf(actor), authorRole: actor.role, message: `Escalated to ScratchX (${body.escalationType}): ${note}`.slice(0, 5000), isInternalNote: true });
    ticket.history.push({ action: 'escalated', ...by(actor), note: `${body.escalationType}: ${note}`.slice(0, 500), at: now });
    await ticket.save();
    await notify(ticket.requesterId, requesterRole, 'Your ticket went to ScratchX', `${ticket.subject} is now with the ScratchX team.`, ticket._id);
    return { ticket: forViewer(ticket, relation), summary: `Escalated a ticket to ScratchX (${body.escalationType})` };
  }

  if (action === 'request_priority') {
    if (!isSd) throw new AuthorizationError('Only the Super Distributor asks for a priority change.');
    if (!isOpen) throw new ConflictError('This ticket is closed.');
    if (!TICKET_PRIORITIES.includes(body.priority)) throw new ValidationError('Choose a priority.');
    if (body.priority === ticket.priority) throw new ConflictError(`It is already ${ticket.priority}.`);
    if (ticket.priorityChangeRequested?.status === 'pending') throw new ConflictError('A priority change is already waiting for ScratchX.');
    const reason = String(body.reason || '').trim();
    if (!reason) throw new ValidationError('Say why the priority should change.');
    ticket.priorityChangeRequested = { to: body.priority, reason: reason.slice(0, 500), byId: actor._id, at: now, status: 'pending', decidedAt: null };
    ticket.history.push({ action: 'priority_requested', ...by(actor), note: `${ticket.priority} → ${body.priority}: ${reason}`.slice(0, 500), at: now });
    await ticket.save();
    return { ticket: forViewer(ticket, relation), summary: `Asked ScratchX to change a ticket’s priority to ${body.priority}` };
  }

  if (action === 'reopen') {
    if (isOpen) throw new ConflictError('This ticket is already open.');
    if (relation === 'distributor') throw new AuthorizationError('The person who raised it, or the Super Distributor, can reopen it.');
    if (ticket.resolvedAt && now - ticket.resolvedAt > 14 * 24 * HOUR) throw new ConflictError('It was resolved more than 14 days ago. Raise a new ticket instead.');
    Object.assign(ticket, { status: 'Open', resolvedAt: null, closedAt: null, resolvedBy: null, resolvedByRole: null });
    ticket.history.push({ action: 'reopened', ...by(actor), note: String(body.note || '').trim().slice(0, 500) || null, at: now });
    await ticket.save();
    return { ticket: forViewer(ticket, relation), summary: 'Reopened a ticket' };
  }

  throw new ValidationError('Choose reply, resolve, escalate, request_priority or reopen.');
}

/** ScratchX accepts or declines a Super Distributor's priority request. */
export async function decidePriorityRequest(admin, ticket, accept, { now = new Date() } = {}) {
  const req = ticket.priorityChangeRequested;
  if (req?.status !== 'pending') throw new ConflictError('There is no priority change waiting.');
  const from = ticket.priority;
  if (accept) ticket.priority = req.to;
  ticket.priorityChangeRequested = { ...(req.toObject ? req.toObject() : req), status: accept ? 'accepted' : 'declined', decidedAt: now };
  ticket.history.push({ action: accept ? 'priority_accepted' : 'priority_declined', ...by(admin), note: `${from} → ${req.to}`, at: now });
  await ticket.save();
  await notify(req.byId, 'Super_Distributor', accept ? 'Priority change accepted' : 'Priority change declined', `${ticket.subject}: ${accept ? `now ${req.to}` : `stays ${from}`}.`, ticket._id);
  return ticket;
}

/** History for a ScratchX status change or reply (admin route); resolution records who resolved. */
export function recordAdminAction(ticket, admin, action, note, { now = new Date() } = {}) {
  if (action === 'status' && ticket.status === 'Resolved') Object.assign(ticket, { resolvedBy: admin._id, resolvedByRole: admin.role });
  if (action === 'status' && ['Open', 'In Progress'].includes(ticket.status)) Object.assign(ticket, { resolvedBy: null, resolvedByRole: null });
  ticket.history.push({ action, ...by(admin), note: note ? String(note).slice(0, 500) : null, at: now });
}

/** Tell the requester (and the network's Super Distributor) about a ScratchX reply or resolution. */
export async function notifyAdminUpdate(ticket, what) {
  const title = what === 'resolved' ? 'Your ticket is resolved' : 'ScratchX replied to your ticket';
  await notify(ticket.requesterId?._id || ticket.requesterId, ticket.requesterRole, title, ticket.subject, ticket._id);
  if (ticket.networkSuperDistributorId && ticket.escalatedAt) {
    await notify(ticket.networkSuperDistributorId, 'Super_Distributor', `ScratchX ${what === 'resolved' ? 'resolved' : 'replied to'} an escalated ticket`, ticket.subject, ticket._id);
  }
}

// ─── Metrics ──────────────────────────────────────────────────────────────────

/**
 * A Super Distributor's support numbers for [start, end):
 *  raised; resolved; resolvedWithoutScratchX (resolved and never escalated) and its rate;
 *  escalated; escalations resolved within `slaHours` of escalation and that rate;
 *  medianResolutionHours (raised → resolved, tickets resolved in the period).
 */
export async function supportMetrics(superDistributorId, { start, end, slaHours = 48 } = {}) {
  const network = { networkSuperDistributorId: oid(superDistributorId), requesterId: { $ne: oid(superDistributorId) } };
  const [raised, resolved, escalated] = await Promise.all([
    SupportTicket.countDocuments({ ...network, createdAt: { $gte: start, $lt: end } }),
    SupportTicket.find({ ...network, resolvedAt: { $gte: start, $lt: end } }).select('createdAt resolvedAt escalatedAt').lean(),
    SupportTicket.find({ ...network, escalatedAt: { $gte: start, $lt: end } }).select('escalatedAt resolvedAt').lean(),
  ]);
  const withoutScratchX = resolved.filter((t) => !t.escalatedAt).length;
  const withinSla = escalated.filter((t) => t.resolvedAt && t.resolvedAt - t.escalatedAt <= slaHours * HOUR).length;
  // Escalations still open whose SLA hasn't run out yet aren't counted either way.
  const now = new Date();
  const decided = escalated.filter((t) => t.resolvedAt || now - t.escalatedAt > slaHours * HOUR).length;
  const hours = resolved.map((t) => (t.resolvedAt - t.createdAt) / HOUR).sort((a, b) => a - b);
  const median = hours.length ? Math.round((hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2) * 10) / 10 : null;
  const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    raised,
    resolved: resolved.length,
    resolvedWithoutScratchX: withoutScratchX,
    resolvedWithoutScratchXRate: rate(withoutScratchX, resolved.length),
    escalated: escalated.length,
    escalationsWithinSla: withinSla,
    escalationsWithinSlaRate: rate(withinSla, decided),
    slaHours,
    medianResolutionHours: median,
  };
}
