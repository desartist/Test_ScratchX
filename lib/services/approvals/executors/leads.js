/**
 * LEAD_MERGE (docs/super-distributor.md, P1 step 12): two leads for the same business. The kept
 * lead gets the other's notes and timeline; the other becomes Lost ("Merged into …") and points
 * at the kept one (mergedIntoId). Its open follow-up is cancelled. Raised by the Super
 * Distributor or a Distributor, for leads in their scope.
 */
import Lead from '@/models/leadModel';
import Task from '@/models/taskModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { assertInScope } from '@/lib/services/network/scope';
import { currentLeadStatus, WON_LEAD_STATUSES } from '@/lib/leadStages';
import { requireId, opt } from './helpers';

async function pair(scope, payload, session) {
  const keepId = requireId(payload, 'keepLeadId', 'lead to keep');
  const mergeId = requireId(payload, 'mergeLeadId', 'lead to merge into it');
  if (keepId === mergeId) throw new ValidationError('Choose two different leads.');
  await assertInScope(scope, 'lead', keepId);
  await assertInScope(scope, 'lead', mergeId);
  const [keep, merge] = await Promise.all([Lead.findById(keepId).session(session || null), Lead.findById(mergeId).session(session || null)]);
  if (WON_LEAD_STATUSES.includes(currentLeadStatus(merge.status))) throw new ConflictError('The lead to merge is already a retailer; keep that one instead.');
  if (merge.mergedIntoId) throw new ConflictError('That lead was already merged.');
  return { keep, merge };
}

export const LEAD_MERGE = {
  label: 'Merge duplicate leads',
  requesterRoles: ['Super_Distributor', 'Distributor'],
  async validate(payload, { scope }) {
    const { keep, merge } = await pair(scope, payload);
    return {
      payload: { keepLeadId: String(keep._id), mergeLeadId: String(merge._id) },
      subjectType: 'Lead',
      subjectId: String(keep._id),
      subjectLabel: `${merge.businessName} → ${keep.businessName}`,
      snapshot: { keep: keep.businessName, merge: merge.businessName, mergeStatus: currentLeadStatus(merge.status), notesMoving: merge.notes.length },
    };
  },
  async execute(payload, { session, requesterScope, request }) {
    const { keep, merge } = await pair(requesterScope, payload, session);
    const now = new Date();
    const by = { actorId: request.requesterId, actorName: request.requesterName || 'Request' };
    keep.notes.push(...merge.notes.map((n) => ({ ...n.toObject(), message: `[from ${merge.businessName}] ${n.message}` })));
    keep.timeline.push(...merge.timeline.map((t) => ({ ...t.toObject(), detail: `[from ${merge.businessName}] ${t.detail || ''}`.trim() })));
    keep.timeline.push({ event: 'merged', detail: `Merged in ${merge.businessName} (${request.requestNumber})`, ...by, at: now });
    if (!keep.pincode && merge.pincode) keep.pincode = merge.pincode;
    if (!keep.email && merge.email) keep.email = merge.email;
    const before = currentLeadStatus(merge.status);
    merge.status = 'Lost';
    merge.lostReason = `Merged into ${keep.businessName}`.slice(0, 200);
    merge.mergedIntoId = keep._id;
    merge.nextFollowUpDate = null;
    merge.timeline.push({ event: 'merged', detail: `Merged into ${keep.businessName} (${request.requestNumber})`, ...by, at: now });
    await keep.save(opt(session));
    await merge.save(opt(session));
    await Task.updateMany(
      { type: 'follow_up', relatedType: 'Lead', relatedId: merge._id, status: 'open' },
      { $set: { status: 'cancelled' }, $push: { history: { event: 'cancelled', detail: 'Lead merged', byName: 'ScratchX', at: now } } },
      opt(session)
    );
    return { keepLeadId: String(keep._id), mergeLeadId: String(merge._id), before: { mergeStatus: before }, after: { mergeStatus: 'Lost', mergedInto: keep.businessName } };
  },
};
