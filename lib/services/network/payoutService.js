/**
 * Commission approval, payouts and bank verification (docs/super-distributor.md, P1 step 8).
 * Super_Admin only (the routes check); every change is audited by the route with a reason.
 *
 * Commission: pending → approved (ScratchX approves an earner's lines, optionally up to a
 * month) → paid (when the payout that holds it completes).
 *
 * Payout: built from an earner's approved lines that no payout holds yet (net must be above
 * zero). The build reserves those lines in one transaction (Commission.payoutId), so a line
 * can never be in two payouts. Cancelling or failing releases them; completing — with the
 * bank / UPI reference — marks them paid. A payout can't be approved until the earner's bank
 * details are verified; the details are copied onto the payout at approval.
 * This only RECORDS a payment made outside the app.
 */
import mongoose from 'mongoose';
import Commission from '@/models/commissionModel';
import DistributorPayout, { PAYOUT_METHODS } from '@/models/distributorPayoutModel';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, NotFoundError, ConflictError } from '@/lib/errors';
import { notificationOwnerType } from '@/lib/ownerType';
import { notifyAccount } from './businessNotify';
import { runInTransaction } from '@/lib/services/approvals/transaction';
import { round2 } from './commissionLedger';

const EARNER_ROLES = ['Distributor', 'Super_Distributor'];
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const company = (a) => a?.profile?.companyName || a?.name || a?.email || '—';
const opt = (session) => (session ? { session } : {});
const inr = (n) => `₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

function notify(earner, title, message) {
  return notifyAccount(earner, {
    type: 'payout_processed',
    title,
    message,
    actionUrl: earner.role === 'Super_Distributor' ? '/sd-earnings' : '/commissions',
    actionText: 'Open earnings',
  });
}

async function loadEarner(id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Account not found');
  const earner = await Account.findOne({ _id: id, role: { $in: EARNER_ROLES } }).select('name email role status profile.companyName paymentDetails').lean();
  if (!earner) throw new NotFoundError('Distributor or Super Distributor not found');
  return earner;
}

function checkPeriod(upToPeriod) {
  if (upToPeriod && !PERIOD.test(upToPeriod)) throw new ValidationError('Month must look like 2026-12');
  return upToPeriod || null;
}

// ─── Commission approval ──────────────────────────────────────────────────────

/** Every earner with commission waiting, and their totals by status. */
export async function commissionQueue({ status = 'pending' } = {}) {
  const rows = await Commission.aggregate([
    { $group: { _id: { earner: '$distributorId', status: '$status' }, total: { $sum: '$totalEarning' }, count: { $sum: 1 } } },
  ]);
  const unreserved = await Commission.aggregate([
    { $match: { status: 'approved', payoutId: null } },
    { $group: { _id: '$distributorId', total: { $sum: '$totalEarning' }, count: { $sum: 1 } } },
  ]);
  const earners = await Account.find({ _id: { $in: [...new Set(rows.map((r) => String(r._id.earner)))] } })
    .select('name email role status profile.companyName paymentDetails.verified paymentDetails.accountNumber paymentDetails.upiId')
    .lean();
  const ready = new Map(unreserved.map((r) => [String(r._id), r]));
  return earners
    .map((e) => {
      const mine = rows.filter((r) => String(r._id.earner) === String(e._id));
      const of = (s) => mine.find((r) => r._id.status === s) || { total: 0, count: 0 };
      return {
        _id: e._id,
        name: company(e),
        role: e.role,
        status: e.status,
        bank: { hasDetails: !!(e.paymentDetails?.accountNumber || e.paymentDetails?.upiId), verified: !!e.paymentDetails?.verified },
        pending: { total: round2(of('pending').total), count: of('pending').count },
        approved: { total: round2(of('approved').total), count: of('approved').count },
        paid: { total: round2(of('paid').total), count: of('paid').count },
        readyToPay: { total: round2(ready.get(String(e._id))?.total || 0), count: ready.get(String(e._id))?.count || 0 },
      };
    })
    .filter((e) => (status === 'pending' ? e.pending.count > 0 : status === 'ready' ? e.readyToPay.total > 0 : true))
    .sort((a, b) => b.pending.total + b.readyToPay.total - (a.pending.total + a.readyToPay.total));
}

/** Approve an earner's pending lines (all, or up to and including `upToPeriod`). */
export async function approveCommissions(admin, earnerId, { upToPeriod, now = new Date() } = {}) {
  const earner = await loadEarner(earnerId);
  const period = checkPeriod(upToPeriod);
  const query = { distributorId: earner._id, status: 'pending', ...(period ? { period: { $lte: period } } : {}) };
  const lines = await Commission.find(query).select('totalEarning').lean();
  if (!lines.length) throw new ConflictError('Nothing is waiting for approval.');
  const res = await Commission.updateMany({ _id: { $in: lines.map((l) => l._id) }, status: 'pending' }, { $set: { status: 'approved', approvedAt: now, approvedBy: admin._id } });
  const total = round2(lines.reduce((t, l) => t + (l.totalEarning || 0), 0));
  try {
    await Notification.create({
      ownerId: earner._id,
      ownerType: notificationOwnerType(earner.role),
      type: 'commission_earned',
      title: 'Commission approved',
      message: `${inr(total)} of commission${period ? ` up to ${period}` : ''} is approved and will be paid in the next payout.`,
      actionUrl: earner.role === 'Super_Distributor' ? '/sd-earnings' : '/commissions',
      actionText: 'Open earnings',
    });
  } catch (error) {
    console.error('[payoutService] notification failed:', error);
  }
  return { earner: { _id: earner._id, name: company(earner) }, approved: res.modifiedCount, total };
}

// ─── Payouts ──────────────────────────────────────────────────────────────────

const IST = 330 * 60 * 1000;
async function newPayoutId(session) {
  const year = new Date(Date.now() + IST).getUTCFullYear();
  for (let i = 0; i < 5; i += 1) {
    const id = `PO-2K${String(year).slice(2)}-${String(Math.floor(100000 + Math.random() * 900000))}`;
    if (!(await DistributorPayout.exists({ payoutId: id }).session(session || null))) return id;
  }
  throw new ConflictError('Could not number the payout. Try again.');
}

const by = (admin, from, to, reason) => ({ from, to, byId: admin._id, byName: admin.name || admin.email, reason: reason || null, at: new Date() });

/** A draft payout of the earner's approved, unpaid lines (up to `upToPeriod`). */
export async function createPayout(admin, earnerId, { upToPeriod, notes } = {}) {
  const earner = await loadEarner(earnerId);
  const period = checkPeriod(upToPeriod);
  return runInTransaction(async (session) => {
    const lines = await Commission.find({ distributorId: earner._id, status: 'approved', payoutId: null, ...(period ? { period: { $lte: period } } : {}) })
      .select('kind totalEarning')
      .session(session)
      .lean();
    const sum = (f) => round2(lines.filter(f).reduce((t, l) => t + (l.totalEarning || 0), 0));
    const net = sum(() => true);
    if (!lines.length || net <= 0) throw new ConflictError('There is no approved commission above zero to pay.');
    const [payout] = await DistributorPayout.create(
      [
        {
          payoutId: await newPayoutId(session),
          earnerId: earner._id,
          earnerRole: earner.role,
          earnerName: company(earner),
          upToPeriod: period,
          commissionsIncluded: lines.map((l) => l._id),
          commissionCount: lines.length,
          totalCommissions: sum((l) => ['direct', 'override'].includes(l.kind || 'direct')),
          adjustments: sum((l) => l.kind === 'adjustment'),
          reversals: sum((l) => l.kind === 'reversal'),
          payoutAmount: net,
          notes: notes ? String(notes).slice(0, 1000) : null,
          status: 'draft',
          history: [by(admin, null, 'draft', 'Built from approved commission')],
          createdBy: admin._id,
        },
      ],
      { session }
    );
    const held = await Commission.updateMany({ _id: { $in: lines.map((l) => l._id) }, status: 'approved', payoutId: null }, { $set: { payoutId: payout._id } }, { session });
    if (held.modifiedCount !== lines.length) throw new ConflictError('Some of these lines changed meanwhile. Try again.');
    return payout.toObject();
  });
}

const DONE = { submit: 'sent for approval', approve: 'approved', process: 'marked as sending', complete: 'completed', fail: 'marked failed', cancel: 'cancelled' };

const MOVES = {
  submit: { from: ['draft'], to: 'pending_approval' },
  approve: { from: ['pending_approval'], to: 'approved' },
  process: { from: ['approved', 'failed'], to: 'processing' },
  complete: { from: ['processing'], to: 'completed' },
  fail: { from: ['processing'], to: 'failed' },
  cancel: { from: ['draft', 'pending_approval', 'approved', 'failed'], to: 'cancelled' },
};

/**
 * Moves a payout one step. action: submit | approve | process | complete | fail | cancel.
 * approve needs the earner's bank details verified and a payment method (bank_transfer | upi);
 * complete needs the bank / UPI reference (utrNumber); fail needs a reason.
 */
export async function movePayout(admin, payoutId, action, { reason, paymentMethod, utrNumber } = {}, { now = new Date() } = {}) {
  const move = MOVES[action];
  if (!move) throw new ValidationError(`Choose one of: ${Object.keys(MOVES).join(', ')}`);
  if (!mongoose.isValidObjectId(payoutId)) throw new NotFoundError('Payout not found');

  const result = await runInTransaction(async (session) => {
    const payout = await DistributorPayout.findById(payoutId).session(session);
    if (!payout) throw new NotFoundError('Payout not found');
    if (!move.from.includes(payout.status)) throw new ConflictError(`A ${payout.status.replace('_', ' ')} payout can’t be ${DONE[action]}.`);
    const from = payout.status;
    const set = { status: move.to };

    if (action === 'approve') {
      const earner = await Account.findById(payout.earnerId).select('paymentDetails status').session(session).lean();
      const d = earner?.paymentDetails || {};
      if (!d.verified) throw new ConflictError('Verify the earner’s bank details first.');
      if (!PAYOUT_METHODS.includes(paymentMethod)) throw new ValidationError('Choose bank transfer or UPI.');
      if (paymentMethod === 'bank_transfer' && !(d.accountNumber && d.ifscCode)) throw new ConflictError('They have no bank account on file. Pay by UPI or ask them to add one.');
      if (paymentMethod === 'upi' && !d.upiId) throw new ConflictError('They have no UPI ID on file.');
      Object.assign(set, {
        paymentMethod,
        approvedAt: now,
        approvedBy: admin._id,
        bankDetails: { accountHolderName: d.accountHolderName, accountNumber: d.accountNumber, ifscCode: d.ifscCode, bankName: d.bankName, upiId: d.upiId },
      });
    }
    if (action === 'process') set.processedAt = now;
    if (action === 'complete') {
      const ref = String(utrNumber || '').trim();
      if (ref.length < 6) throw new ValidationError('Enter the bank (UTR) or UPI reference of the transfer.');
      Object.assign(set, { completedAt: now, utrNumber: ref.slice(0, 64) });
      const paid = await Commission.updateMany({ payoutId: payout._id, status: 'approved' }, { $set: { status: 'paid', paidAt: now } }, { session });
      if (paid.modifiedCount !== payout.commissionCount) throw new ConflictError('The lines in this payout changed. Check them before completing.');
    }
    if (action === 'fail') {
      if (!String(reason || '').trim()) throw new ValidationError('Say why the transfer failed.');
      Object.assign(set, { failedAt: now, failureReason: String(reason).trim().slice(0, 500) });
    }
    if (action === 'cancel') {
      set.cancelledAt = now;
      await Commission.updateMany({ payoutId: payout._id, status: 'approved' }, { $set: { payoutId: null } }, { session });
    }

    const done = await DistributorPayout.updateOne({ _id: payout._id, status: from }, { $set: set, $push: { history: by(admin, from, move.to, reason) } }, opt(session));
    if (done.modifiedCount !== 1) throw new ConflictError('This payout changed meanwhile. Reload it.');
    return { from, to: move.to, payout: await DistributorPayout.findById(payout._id).session(session).lean() };
  });

  const earner = await Account.findById(result.payout.earnerId).select('role').lean();
  const amount = inr(result.payout.payoutAmount);
  const messages = {
    approved: ['Payout approved', `A payout of ${amount} is approved and will be sent soon.`],
    processing: ['Payout being sent', `${amount} is being transferred to you.`],
    completed: ['Payout sent', `${amount} was sent to you. Reference: ${result.payout.utrNumber}.`],
    failed: ['Payout failed', `The transfer of ${amount} failed: ${result.payout.failureReason}. ScratchX will retry.`],
    cancelled: from => (from === 'draft' || from === 'pending_approval' ? null : ['Payout cancelled', `The payout of ${amount} was cancelled. The commission stays approved for a later payout.`]),
  };
  let msg = messages[result.to];
  if (typeof msg === 'function') msg = msg(result.from);
  if (msg && earner) await notify({ _id: result.payout.earnerId, role: earner.role }, msg[0], msg[1]);
  return result;
}

export async function listPayouts({ status, earnerId, page = 1, limit = 25 } = {}) {
  const query = { ...(status && status !== 'all' ? { status } : {}), ...(earnerId ? { earnerId: oid(earnerId) } : {}) };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const [payouts, total, counts] = await Promise.all([
    DistributorPayout.find(query).select('-commissionsIncluded').sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).lean(),
    DistributorPayout.countDocuments(query),
    DistributorPayout.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  return { total, page: p, limit: l, counts: Object.fromEntries(counts.map((c) => [c._id, c.n])), payouts };
}

/** An earner's own payouts, with only the last 4 digits of the account. */
export async function earnerPayouts(earnerId) {
  const payouts = await DistributorPayout.find({ earnerId: oid(earnerId), status: { $ne: 'draft' } })
    .select('payoutId status payoutAmount totalCommissions adjustments reversals commissionCount paymentMethod bankDetails.accountNumber bankDetails.upiId utrNumber approvedAt completedAt failureReason createdAt upToPeriod')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return payouts.map(({ bankDetails, ...p }) => ({
    ...p,
    paidTo: p.paymentMethod === 'upi' ? bankDetails?.upiId || null : bankDetails?.accountNumber ? `A/c ••••${String(bankDetails.accountNumber).slice(-4)}` : null,
  }));
}

// ─── Bank details ─────────────────────────────────────────────────────────────

/** Earners' payout details for ScratchX to verify (full numbers: Super_Admin only). */
export async function bankDetailsQueue({ verified } = {}) {
  const query = {
    role: { $in: EARNER_ROLES },
    $or: [{ 'paymentDetails.accountNumber': { $nin: [null, ''] } }, { 'paymentDetails.upiId': { $nin: [null, ''] } }],
    ...(verified === 'true' ? { 'paymentDetails.verified': true } : verified === 'false' ? { 'paymentDetails.verified': { $ne: true } } : {}),
  };
  const accounts = await Account.find(query)
    .select('name email role status profile.companyName paymentDetails.accountHolderName paymentDetails.accountNumber paymentDetails.ifscCode paymentDetails.bankName paymentDetails.upiId paymentDetails.verified paymentDetails.verifiedAt')
    .sort({ 'paymentDetails.verified': 1, updatedAt: -1 })
    .limit(200)
    .lean();
  return accounts.map((a) => ({ _id: a._id, name: company(a), email: a.email, role: a.role, status: a.status, paymentDetails: a.paymentDetails }));
}

export async function setBankVerified(admin, accountId, verified, { now = new Date() } = {}) {
  const earner = await loadEarner(accountId);
  const d = earner.paymentDetails || {};
  if (verified && !(d.accountNumber || d.upiId)) throw new ConflictError('They have no bank account or UPI ID to verify.');
  await Account.updateOne(
    { _id: earner._id },
    { $set: { 'paymentDetails.verified': !!verified, 'paymentDetails.verifiedBy': verified ? admin._id : null, 'paymentDetails.verifiedAt': verified ? now : null } }
  );
  await notify(
    earner,
    verified ? 'Payout details verified' : 'Payout details need attention',
    verified ? 'ScratchX verified your bank details. Payouts can now be sent to them.' : 'ScratchX could not verify your bank details. Check them in Settings.'
  );
  return { _id: earner._id, name: company(earner), verified: !!verified };
}
