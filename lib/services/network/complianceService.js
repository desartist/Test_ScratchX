/**
 * Compliance flags and the Compliance score (docs/super-distributor.md, P1 step 11; spec KRA 17).
 *
 * Flags (models/complianceFlagModel.js), on a Distributor or Super Distributor:
 *  - out_of_territory (auto, low): a lead or retailer saved with a pincode in another
 *    distributor's territory — once per record and pincode (territoryTools.checkTerritory).
 *  - expired_documents (auto, high): a Super Distributor whose appointment has ended — once per
 *    end date (the daily job).
 *  - complaint / other (manual): raised by the Super Distributor on one of their distributors, or by
 *    ScratchX on anyone.
 * Only ScratchX resolves a flag, with a note. A new flag tells the network's Super Distributor;
 * resolving tells them too.
 *
 * Compliance score for a month = max(0, 100 − deductions) (settings, defaults in brackets):
 *   each flag open at the month's end: low (2) / medium (5) / high (10)
 *   each network request rejected for policy in the month (5)
 *   each network request document ScratchX rejected in the month (3)
 */
import mongoose from 'mongoose';
import ComplianceFlag, { FLAG_TYPES, FLAG_SEVERITIES } from '@/models/complianceFlagModel';
import ApprovalRequest from '@/models/approvalRequestModel';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, NotFoundError, ConflictError, AuthorizationError } from '@/lib/errors';
import { assertInScope } from './scope';
import { istMonthFromKey } from './metrics';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const company = (a) => a?.profile?.companyName || a?.name || a?.email || 'an account';
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const DEFAULT_SEVERITY = { out_of_territory: 'low', expired_documents: 'high', complaint: 'medium', other: 'medium' };

async function tellNetwork(flag, title, message) {
  if (!flag.superDistributorId) return;
  try {
    await Notification.create({
      ownerId: flag.superDistributorId,
      ownerType: 'super_distributor',
      type: 'compliance_flag',
      title,
      message: message.slice(0, 300),
      severity: flag.severity === 'high' ? 'high' : 'medium',
      actionUrl: '/sd-compliance',
      actionText: 'Open compliance',
    });
  } catch (error) {
    console.error('[complianceService] notification failed:', error);
  }
}

/** Who is flagged, and their network. */
async function subjectOf(accountId) {
  if (!mongoose.isValidObjectId(accountId)) throw new NotFoundError('Account not found');
  const account = await Account.findOne({ _id: accountId, role: { $in: ['Distributor', 'Super_Distributor'] } })
    .select('name email role profile.companyName superDistributorId')
    .lean();
  if (!account) throw new NotFoundError('Distributor or Super Distributor not found');
  return { account, superDistributorId: account.role === 'Super_Distributor' ? account._id : account.superDistributorId || null };
}

/** An automatic flag, written once per sourceKey. Never throws (it rides along with other saves). */
export async function raiseAutoFlag({ accountId, type, title, details, relatedType = null, relatedId = null, sourceKey }) {
  try {
    if (await ComplianceFlag.exists({ sourceKey })) return null;
    const { account, superDistributorId } = await subjectOf(accountId);
    const flag = await ComplianceFlag.create({
      accountId: account._id,
      accountRole: account.role,
      superDistributorId,
      type,
      severity: DEFAULT_SEVERITY[type],
      source: 'auto',
      title: clean(title, 200),
      details: details ? clean(details, 3000) : null,
      relatedType,
      relatedId,
      sourceKey,
    });
    await tellNetwork(flag, 'New compliance flag', `${company(account)}: ${flag.title}`);
    return flag.toObject();
  } catch (error) {
    if (error?.code !== 11000) console.error('[complianceService] auto flag failed:', error);
    return null;
  }
}

/**
 * A manual flag. A Super Distributor flags their own distributors (scope check); ScratchX anyone.
 * input: { accountId, type: complaint|other|out_of_territory|expired_documents, severity?, title, details? }
 */
export async function raiseManualFlag(actor, scope, input = {}) {
  if (actor.role === 'Super_Distributor') {
    if (scope?.readOnly) throw new AuthorizationError('This view is read-only.');
    await assertInScope(scope, 'distributor', input.accountId);
  } else if (actor.role !== 'Super_Admin') {
    throw new AuthorizationError('Only Super Distributors and ScratchX raise compliance flags.');
  }
  if (!FLAG_TYPES.includes(input.type)) throw new ValidationError('Choose the kind of issue.');
  const severity = input.severity || DEFAULT_SEVERITY[input.type];
  if (!FLAG_SEVERITIES.includes(severity)) throw new ValidationError('Severity is low, medium or high.');
  const title = clean(input.title, 200);
  if (!title) throw new ValidationError('Say what the issue is.');
  const { account, superDistributorId } = await subjectOf(input.accountId);
  const flag = await ComplianceFlag.create({
    accountId: account._id,
    accountRole: account.role,
    superDistributorId,
    type: input.type,
    severity,
    source: 'manual',
    title,
    details: input.details ? clean(input.details, 3000) : null,
    raisedBy: actor._id,
    raisedByRole: actor.role,
  });
  if (actor.role === 'Super_Admin') await tellNetwork(flag, 'ScratchX raised a compliance flag', `${company(account)}: ${title}`);
  return flag.toObject();
}

/** Only ScratchX resolves, with a note. */
export async function resolveFlag(admin, id, note, { now = new Date() } = {}) {
  if (admin.role !== 'Super_Admin') throw new AuthorizationError('Only ScratchX resolves compliance flags.');
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Flag not found');
  const text = clean(note, 2000);
  if (!text) throw new ValidationError('Say how it was resolved.');
  const flag = await ComplianceFlag.findOneAndUpdate(
    { _id: id, status: 'open' },
    { $set: { status: 'resolved', resolvedBy: admin._id, resolvedAt: now, resolutionNote: text } },
    { new: true }
  ).lean();
  if (!flag) {
    if (await ComplianceFlag.exists({ _id: id })) throw new ConflictError('This flag is already resolved.');
    throw new NotFoundError('Flag not found');
  }
  await tellNetwork(flag, 'Compliance flag resolved', `${flag.title}: ${text}`);
  return flag;
}

/** Flags, newest first, with who is flagged. filter is a ComplianceFlag query. */
export async function listFlags(filter, { status = 'open', type, page = 1, limit = 50 } = {}) {
  const query = { ...filter, ...(status && status !== 'all' ? { status } : {}), ...(type && FLAG_TYPES.includes(type) ? { type } : {}) };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
  const [flags, total, open] = await Promise.all([
    ComplianceFlag.find(query).sort({ status: 1, createdAt: -1 }).skip((p - 1) * l).limit(l).lean(),
    ComplianceFlag.countDocuments(query),
    ComplianceFlag.aggregate([{ $match: { ...filter, status: 'open' } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
  ]);
  const people = await Account.find({ _id: { $in: [...new Set(flags.flatMap((f) => [f.accountId, f.raisedBy, f.superDistributorId]).filter(Boolean).map(String))] } })
    .select('name email role profile.companyName')
    .lean();
  const by = new Map(people.map((a) => [String(a._id), a]));
  return {
    total,
    page: p,
    limit: l,
    open: Object.fromEntries(FLAG_SEVERITIES.map((s) => [s, open.find((o) => o._id === s)?.n || 0])),
    flags: flags.map((f) => ({
      ...f,
      account: { _id: f.accountId, name: company(by.get(String(f.accountId))), role: f.accountRole },
      network: f.superDistributorId ? company(by.get(String(f.superDistributorId))) : null,
      raisedByName: f.raisedBy ? by.get(String(f.raisedBy))?.name || 'someone' : 'ScratchX (automatic)',
    })),
  };
}

/** A Super Distributor's flags: on themselves and on their distributors. */
export function networkFlagFilter(scope) {
  return { $or: [{ superDistributorId: oid(scope.superDistributorId) }, { accountId: { $in: (scope.distributorIds || []).map(oid) } }] };
}

// ─── The daily sweep ──────────────────────────────────────────────────────────

/** Super Distributors whose appointment has ended get one high flag per end date. */
export async function sweepExpiredAppointments({ now = new Date() } = {}) {
  const ended = await Account.find({ role: 'Super_Distributor', status: { $ne: 'deactivated' }, 'profile.appointmentEnd': { $ne: null, $lt: now } })
    .select('profile.appointmentEnd')
    .lean();
  let raised = 0;
  for (const sd of ended) {
    const end = new Date(sd.profile.appointmentEnd);
    const flag = await raiseAutoFlag({
      accountId: sd._id,
      type: 'expired_documents',
      title: 'Appointment has ended',
      details: `The appointment ended on ${end.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })}. Renew the appointment and agreement, or end the role.`,
      relatedType: 'Account',
      relatedId: sd._id,
      sourceKey: `appointment:${sd._id}:${end.toISOString().slice(0, 10)}`,
    });
    if (flag) raised += 1;
  }
  return { checked: ended.length, raised };
}

// ─── The score ────────────────────────────────────────────────────────────────

/**
 * The Compliance component for one network and month: { score, openFlags: {low, medium, high},
 * policyRejections, documentsRejected, deductions }.
 */
export async function complianceMeasures(scope, monthKey, settings) {
  const { start, end } = istMonthFromKey(monthKey);
  const sdId = oid(scope.superDistributorId);
  const openAtEnd = { createdAt: { $lt: end }, $or: [{ status: 'open' }, { resolvedAt: { $gte: end } }] };
  const [flags, policyRejections, docs] = await Promise.all([
    ComplianceFlag.aggregate([{ $match: { $and: [networkFlagFilter(scope), openAtEnd] } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
    ApprovalRequest.countDocuments({ networkSuperDistributorId: sdId, status: 'rejected', rejectedForPolicy: true, decidedAt: { $gte: start, $lt: end } }),
    ApprovalRequest.aggregate([
      { $match: { networkSuperDistributorId: sdId, 'documents.status': 'rejected' } },
      { $unwind: '$documents' },
      { $match: { 'documents.status': 'rejected', 'documents.reviewedAt': { $gte: start, $lt: end } } },
      { $count: 'n' },
    ]),
  ]);
  const openFlags = Object.fromEntries(FLAG_SEVERITIES.map((s) => [s, flags.find((f) => f._id === s)?.n || 0]));
  const documentsRejected = docs[0]?.n || 0;
  const deductions =
    openFlags.low * settings.complianceFlagLow +
    openFlags.medium * settings.complianceFlagMedium +
    openFlags.high * settings.complianceFlagHigh +
    policyRejections * settings.compliancePolicyRejection +
    documentsRejected * settings.complianceDocumentRejected;
  return { score: Math.max(0, Math.round((100 - deductions) * 10) / 10), openFlags, policyRejections, documentsRejected, deductions };
}

// ─── Request documents ────────────────────────────────────────────────────────

/** ScratchX verifies or rejects one document on a request (by its URL). */
export async function reviewRequestDocument(admin, requestId, { url, status, note }, { now = new Date() } = {}) {
  if (admin.role !== 'Super_Admin') throw new AuthorizationError('Only ScratchX checks documents.');
  if (!['verified', 'rejected'].includes(status)) throw new ValidationError('Choose verified or rejected.');
  if (status === 'rejected' && !clean(note, 500)) throw new ValidationError('Say why the document is rejected.');
  if (!mongoose.isValidObjectId(requestId)) throw new NotFoundError('Request not found');
  const updated = await ApprovalRequest.findOneAndUpdate(
    { _id: requestId, 'documents.url': url },
    {
      $set: { 'documents.$.status': status, 'documents.$.reviewedBy': admin._id, 'documents.$.reviewedAt': now, 'documents.$.reviewNote': clean(note, 500) || null },
      $push: { history: { action: `document_${status}`, from: null, to: 'document', byId: admin._id, byName: admin.name || admin.email, byRole: admin.role, note: `${url}${note ? `: ${clean(note, 300)}` : ''}`, at: now } },
    },
    { new: true }
  ).lean();
  if (!updated) throw new NotFoundError('Document not found on this request');
  if (status === 'rejected') {
    try {
      await Notification.create({
        ownerId: updated.requesterId,
        ownerType: updated.requesterRole === 'Super_Distributor' ? 'super_distributor' : 'distributor',
        type: 'approval_update',
        title: 'A document was rejected',
        message: `${updated.requestNumber}: ${clean(note, 200)}`,
        actionUrl: '/requests',
        actionText: 'Open request',
      });
    } catch (error) {
      console.error('[complianceService] notification failed:', error);
    }
  }
  return updated;
}
