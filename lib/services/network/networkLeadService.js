/**
 * Leads at the Super Distributor level (spec KRA 06):
 *  - a Super Distributor creates retailer leads and gives each to one of their distributors;
 *  - they can move a lead between their own distributors (its Sales Executive is cleared);
 *  - the acquisition funnel: how many leads reached each stage, Lost, and new paying
 *    retailers per month.
 * Everything is checked against the caller's scope; contacts in reads stay masked
 * (networkReadService).
 */
import Lead from '@/models/leadModel';
import Account from '@/models/accountModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { FUNNEL_LEAD_STATUSES, currentLeadStatus } from '@/lib/leadStages';
import { assertInScope } from './scope';
import { newPayingRetailersByMonth } from './metrics';
import { reassignLeadFollowUp } from './taskService';
import { notifyLeadAssigned } from './businessNotify';

const FIELDS = ['businessName', 'ownerName', 'phone', 'email', 'businessCategory', 'city', 'state', 'pincode', 'estimatedValue', 'source'];
const label = (a) => a?.profile?.companyName || a?.name || a?.email;

function cleanFields(input) {
  const out = {};
  for (const f of FIELDS) {
    if (input?.[f] === undefined || input[f] === null || input[f] === '') continue;
    out[f] = f === 'estimatedValue' ? Number(input[f]) : String(input[f]).trim();
  }
  if (!out.businessName || !out.ownerName || !out.phone) throw new ValidationError('Business name, owner name and phone are required.');
  return out;
}

async function saveLead(doc) {
  try {
    return await doc.save();
  } catch (error) {
    if (error?.name === 'ValidationError') throw new ValidationError(Object.values(error.errors)[0]?.message || 'Check the lead details.');
    throw error;
  }
}

/** A new lead, owned by one of the Super Distributor's distributors. */
export async function createNetworkLead(actor, scope, input) {
  if (scope.readOnly || actor.role !== 'Super_Distributor') throw new ValidationError('Only a Super Distributor creates network leads.');
  const distributorId = input?.distributorId;
  await assertInScope(scope, 'distributor', distributorId);
  const distributor = await Account.findById(distributorId).select('name email status profile.companyName').lean();
  if (distributor.status !== 'active') throw new ConflictError(`${label(distributor)} is not active.`);
  const lead = new Lead({
    ...cleanFields(input),
    distributorId: distributor._id,
    createdBy: actor._id,
    timeline: [
      { event: 'created', detail: 'Lead created by the Super Distributor', actorId: actor._id, actorName: actor.name },
      { event: 'assigned', detail: `Given to ${label(distributor)}`, actorId: actor._id, actorName: actor.name },
    ],
  });
  const saved = (await saveLead(lead)).toObject();
  await notifyLeadAssigned({ _id: distributor._id, role: 'Distributor' }, saved, actor.name || actor.email);
  return saved;
}

/** Moves a lead to another of the Super Distributor's distributors. */
export async function moveNetworkLead(actor, scope, leadId, toDistributorId) {
  if (scope.readOnly || actor.role !== 'Super_Distributor') throw new ValidationError('Only a Super Distributor moves network leads.');
  await assertInScope(scope, 'lead', leadId);
  await assertInScope(scope, 'distributor', toDistributorId);
  const lead = await Lead.findById(leadId);
  if (String(lead.distributorId) === String(toDistributorId)) throw new ConflictError('The lead is already with that distributor.');
  if (['Converted', 'Activated'].includes(currentLeadStatus(lead.status))) throw new ConflictError('This lead is already a retailer.');
  const to = await Account.findById(toDistributorId).select('name email status profile.companyName').lean();
  if (to.status !== 'active') throw new ConflictError(`${label(to)} is not active.`);
  const before = { distributorId: lead.distributorId, assignedTo: lead.assignedTo || null };
  lead.distributorId = to._id;
  lead.assignedTo = null;
  lead.timeline.push({ event: 'assigned', detail: `Moved to ${label(to)}`, actorId: actor._id, actorName: actor.name });
  await saveLead(lead);
  await reassignLeadFollowUp(lead); // its open follow-up goes to the new distributor
  await notifyLeadAssigned({ _id: to._id, role: 'Distributor' }, lead, actor.name || actor.email);
  return { lead: lead.toObject(), before, after: { distributorId: to._id, assignedTo: null } };
}

/**
 * The acquisition funnel: for each stage, how many leads reached it (are at it or past it),
 * plus how many were lost, and new paying retailers per month.
 */
export async function leadFunnel(scope, { now = new Date() } = {}) {
  const rows = await Lead.aggregate([{ $match: scope.filters.leads }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  const atStage = new Map();
  for (const r of rows) atStage.set(currentLeadStatus(r._id), (atStage.get(currentLeadStatus(r._id)) || 0) + r.n);
  const reached = FUNNEL_LEAD_STATUSES.map((stage, i) => ({
    stage,
    at: atStage.get(stage) || 0,
    reached: FUNNEL_LEAD_STATUSES.slice(i).reduce((t, s) => t + (atStage.get(s) || 0), 0),
  }));
  const total = reached[0]?.reached || 0;
  return {
    total: total + (atStage.get('Lost') || 0),
    lost: atStage.get('Lost') || 0,
    stages: reached.map((s) => ({ ...s, ofAll: total ? Math.round((s.reached / total) * 1000) / 10 : null })),
    newPayingByMonth: await newPayingRetailersByMonth(scope, { now }),
  };
}

