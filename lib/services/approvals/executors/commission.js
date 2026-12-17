/**
 * COMMISSION_ADJUSTMENT (P1 step 7): a dispute on one commission line.
 *  - A Distributor disputes its own lines; a Super Distributor its own override lines and its
 *    distributors' lines. Only original lines (direct / override) can be disputed.
 *  - amount is signed (+ to add, − to take off), at most ₹1,00,000 either way, and can't take
 *    the line (with its earlier reversals and adjustments) below zero.
 *  - Approving writes one approved "adjustment" line (lib/services/network/commissionLedger.js);
 *    the original line is never edited.
 */
import mongoose from 'mongoose';
import Commission from '@/models/commissionModel';
import Account from '@/models/accountModel';
import { ValidationError, NotFoundError, ConflictError } from '@/lib/errors';
import { writeAdjustment, netOf, round2 } from '@/lib/services/network/commissionLedger';
import { label } from './helpers';

const MAX = 100000;

async function lineFor(scope, requesterId, commissionId, session) {
  if (!mongoose.isValidObjectId(commissionId)) throw new ValidationError('Choose the commission line.');
  const line = await Commission.findById(commissionId).session(session || null).lean();
  if (!line) throw new NotFoundError('Commission line not found');
  const mine = String(line.distributorId) === String(requesterId);
  const myNetwork = scope.viewingAs === 'Super_Distributor' && (scope.distributorIds || []).some((d) => String(d) === String(line.distributorId));
  if (!mine && !myNetwork) throw new NotFoundError('Commission line not found');
  if (!['direct', 'override'].includes(line.kind || 'direct')) throw new ConflictError('Dispute the original line, not a reversal or adjustment.');
  return line;
}

function checkAmount(value) {
  const amount = round2(Number(value));
  if (!Number.isFinite(amount) || amount === 0) throw new ValidationError('Enter the amount to add (positive) or take off (negative).');
  if (Math.abs(amount) > MAX) throw new ValidationError('An adjustment can be at most ₹1,00,000 either way.');
  return amount;
}

export const COMMISSION_ADJUSTMENT = {
  label: 'Correct a commission line',
  requesterRoles: ['Super_Distributor', 'Distributor'],
  async validate(payload, { scope, requester }) {
    const line = await lineFor(scope, requester._id, payload?.commissionId);
    const amount = checkAmount(payload?.amount);
    const net = await netOf(line._id);
    if (round2(net + amount) < 0) throw new ConflictError(`That would take the line below zero (it is ₹${net} now).`);
    const [earner, retailer] = await Promise.all([
      Account.findById(line.distributorId).select('name email profile.companyName').lean(),
      Account.findById(line.merchantId).select('name email profile.storeName businessInfo.businessName').lean(),
    ]);
    return {
      payload: { commissionId: String(line._id), amount },
      subjectType: 'Commission',
      subjectId: String(line._id),
      subjectLabel: `${line.kind === 'override' ? 'Override' : 'Commission'} on ${label(retailer)} (${line.period || ''})`.trim(),
      snapshot: { earner: label(earner), kind: line.kind || 'direct', period: line.period, original: line.totalEarning, net, after: round2(net + amount) },
    };
  },
  async execute(payload, { session, request, requesterScope }) {
    const line = await lineFor(requesterScope, request.requesterId, payload.commissionId, session);
    const amount = checkAmount(payload.amount);
    const net = await netOf(line._id, session);
    if (round2(net + amount) < 0) throw new ConflictError(`That would take the line below zero (it is ₹${net} now).`);
    const { line: adjustment, created } = await writeAdjustment(line, { amount, requestId: request._id, note: request.reason, session });
    if (!created) throw new ConflictError('This adjustment was already written.');
    return { commissionId: String(line._id), adjustmentId: String(adjustment._id), amount, before: { net }, after: { net: round2(net + amount) } };
  },
};
