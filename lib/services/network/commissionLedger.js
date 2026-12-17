/**
 * The commission ledger (docs/super-distributor.md, P1 step 7) — the only writer of
 * models/commissionModel.js.
 *
 * Retailer plan payment (status success, a Merchant's, linked to a plan subscription — add-ons
 * such as extra-store fees earn nothing):
 *   direct    to the retailer's distributor (Payment.distributorId, else the retailer's parent
 *             when that is a Distributor) at profile.commissionRate, else the platform default,
 *             on Payment.amount (before GST);
 *   override  to that distributor's Super Distributor at profile.overrideCommissionRate, on the
 *             same amount. No rate set = no override line.
 * Plan assigned from a distributor's licences (no payment): override only, on the plan's list
 * price before GST (lib/network/planPrices.js). The distributor bought the licence wholesale, so
 * it earns no direct commission on it.
 * Refunded / rejected payment: a reversal line (minus the original) for each line of it.
 * Approved COMMISSION_ADJUSTMENT request: one adjustment line.
 *
 * Lines are never edited. Every line has a sourceKey with a unique index, so recording the
 * same thing twice (a retry, the backfill, two requests at once) writes it once. Nothing here
 * throws into a payment flow: callers wrap it, and it returns what it did.
 */
// Relative imports (with .js): the backfill runs this from a plain node script, which can't
// resolve "@/".
import Commission from '../../../models/commissionModel.js';
import Payment from '../../../models/paymentModel.js';
import Subscription from '../../../models/subscriptionModel.js';
import Account from '../../../models/accountModel.js';
import PlatformSettings from '../../../models/platformSettingsModel.js';
import { planListPrice } from '../../network/planPrices.js';

/** Same rule as platformSettingsService.getEffectiveDefaultCommissionRate. */
async function getEffectiveDefaultCommissionRate() {
  const settings = await PlatformSettings.findOne().select('defaultCommissionRate').lean();
  if (settings?.defaultCommissionRate !== null && settings?.defaultCommissionRate !== undefined) return settings.defaultCommissionRate;
  return parseFloat(process.env.DISTRIBUTOR_COMMISSION_RATE ?? '0');
}

const IST = 330 * 60 * 1000;
export const round2 = (n) => Math.round(n * 100) / 100;
const key = (id) => String(id);

/** IST 'YYYY-MM' of a date. */
export function periodOf(date) {
  const d = new Date(new Date(date).getTime() + IST);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function writeLine(doc, session) {
  // Checked first, and the unique index on sourceKey catches two writers racing.
  const existing = await Commission.findOne({ sourceKey: doc.sourceKey }).session(session || null);
  if (existing) return { line: existing, created: false };
  try {
    const [line] = await Commission.create([doc], session ? { session } : {});
    return { line, created: true };
  } catch (error) {
    if (error?.code === 11000) return { line: await Commission.findOne({ sourceKey: doc.sourceKey }).session(session || null), created: false };
    throw error;
  }
}

async function networkOf(distributor) {
  if (!distributor?.superDistributorId) return null;
  return Account.findOne({ _id: distributor.superDistributorId, role: 'Super_Distributor' }).select('profile.overrideCommissionRate').lean();
}

/** Why a payment earns nothing, or null when it does. */
function notCommissionable(payment, merchant, subscription) {
  if (!payment) return 'Payment not found';
  if (payment.status !== 'success') return 'Payment has not succeeded';
  if (!payment.subscriptionId) return 'Not a plan payment';
  if (merchant?.role !== 'Merchant') return 'Not a retailer’s payment';
  if (!subscription || subscription.ownerType !== 'merchant') return 'Not a retailer plan';
  return null;
}

/**
 * Direct and override lines for one retailer plan payment. Safe to call any number of times.
 * Returns { skipped: reason } or { created: n, lines }.
 */
export async function recordPlanPaymentCommissions(paymentId) {
  const payment = await Payment.findById(paymentId).lean();
  const [merchant, subscription] = await Promise.all([
    payment ? Account.findById(payment.merchantId).select('role parentId').lean() : null,
    payment?.subscriptionId ? Subscription.findById(payment.subscriptionId).select('ownerType planType').lean() : null,
  ]);
  const why = notCommissionable(payment, merchant, subscription);
  if (why) return { skipped: why };

  const distributorId = payment.distributorId || merchant.parentId;
  const distributor = distributorId
    ? await Account.findOne({ _id: distributorId, role: 'Distributor' }).select('profile.commissionRate superDistributorId').lean()
    : null;
  if (!distributor) return { skipped: 'No distributor' };

  const base = round2(payment.amount ?? (payment.totalAmount || 0) - (payment.tax || 0));
  if (!(base > 0)) return { skipped: 'Nothing to pay commission on' };
  const period = periodOf(payment.createdAt || new Date());
  const common = { merchantId: merchant._id, paymentId: payment._id, subscriptionId: payment.subscriptionId, salesAmount: base, basis: 'payment', planType: subscription.planType, period, status: 'pending' };
  const lines = [];

  // A line written before this ledger existed counts as this payment's direct line.
  const legacy = await Commission.exists({ paymentId: payment._id, sourceKey: null });
  if (!legacy) {
    const rate = distributor.profile?.commissionRate ?? (await getEffectiveDefaultCommissionRate());
    if (rate > 0) {
      const amount = round2((base * rate) / 100);
      lines.push(
        await writeLine({
          ...common,
          kind: 'direct',
          distributorId: distributor._id,
          earnerRole: 'Distributor',
          sourceDistributorId: distributor._id,
          superDistributorId: distributor.superDistributorId || null,
          commissionRate: rate,
          commissionAmount: amount,
          totalEarning: amount,
          sourceKey: `payment:${payment._id}:direct`,
        })
      );
    }
  }

  const sd = await networkOf(distributor);
  const overrideRate = sd?.profile?.overrideCommissionRate;
  if (sd && overrideRate > 0) {
    const amount = round2((base * overrideRate) / 100);
    lines.push(
      await writeLine({
        ...common,
        kind: 'override',
        distributorId: sd._id,
        earnerRole: 'Super_Distributor',
        sourceDistributorId: distributor._id,
        superDistributorId: sd._id,
        commissionRate: overrideRate,
        commissionAmount: amount,
        totalEarning: amount,
        sourceKey: `payment:${payment._id}:override`,
      })
    );
  }
  return { created: lines.filter((l) => l.created).length, lines: lines.map((l) => l.line) };
}

/** The Super Distributor's override on a plan assigned from a distributor's licences. */
export async function recordLicenceOverride(subscriptionId) {
  const sub = await Subscription.findById(subscriptionId).select('ownerType ownerId merchantId planType distributorId purchaseDate createdAt').lean();
  if (!sub || sub.ownerType !== 'merchant' || !sub.distributorId) return { skipped: 'Not a licence-assigned retailer plan' };
  const distributor = await Account.findOne({ _id: sub.distributorId, role: 'Distributor' }).select('superDistributorId').lean();
  const sd = await networkOf(distributor);
  const rate = sd?.profile?.overrideCommissionRate;
  if (!sd || !(rate > 0)) return { skipped: 'No Super Distributor override rate' };
  const base = planListPrice(sub.planType);
  if (!(base > 0)) return { skipped: 'Unknown plan price' };
  const amount = round2((base * rate) / 100);
  const result = await writeLine({
    kind: 'override',
    basis: 'licence_list_price',
    distributorId: sd._id,
    earnerRole: 'Super_Distributor',
    sourceDistributorId: distributor._id,
    superDistributorId: sd._id,
    merchantId: sub.merchantId || sub.ownerId,
    subscriptionId: sub._id,
    planType: sub.planType,
    salesAmount: base,
    commissionRate: rate,
    commissionAmount: amount,
    totalEarning: amount,
    status: 'pending',
    period: periodOf(sub.purchaseDate || sub.createdAt || new Date()),
    sourceKey: `licence:${sub._id}:override`,
  });
  return { created: result.created ? 1 : 0, lines: [result.line] };
}

/**
 * A payment was refunded or rejected after it succeeded: each of its lines gets a reversal for
 * minus its amount. A reversal keeps the original's status (pending / approved) so the totals
 * net to zero; if the original was already paid, the reversal is approved and comes off the
 * next payout.
 */
export async function reversePaymentCommissions(paymentId, { reason = 'Payment refunded', now = new Date() } = {}) {
  const lines = await Commission.find({ paymentId, kind: { $in: ['direct', 'override'] } }).lean();
  let created = 0;
  for (const line of lines) {
    const amount = -round2(line.totalEarning || 0);
    if (!amount) continue;
    const result = await writeLine({
      kind: 'reversal',
      basis: line.basis,
      distributorId: line.distributorId,
      earnerRole: line.earnerRole,
      sourceDistributorId: line.sourceDistributorId,
      superDistributorId: line.superDistributorId,
      merchantId: line.merchantId,
      paymentId: line.paymentId,
      subscriptionId: line.subscriptionId,
      planType: line.planType,
      salesAmount: 0,
      commissionRate: line.commissionRate,
      commissionAmount: amount,
      totalEarning: amount,
      status: line.status === 'paid' ? 'approved' : line.status,
      ...(line.status !== 'pending' ? { approvedAt: now } : {}),
      period: periodOf(now),
      adjustsCommissionId: line._id,
      notes: reason,
      sourceKey: `reversal:${line._id}`,
    });
    if (result.created) created += 1;
  }
  return { reversed: created };
}

/** An approved COMMISSION_ADJUSTMENT: one approved line of ±amount against `original`. */
export async function writeAdjustment(original, { amount, requestId, note, session, now = new Date() }) {
  const value = round2(amount);
  return writeLine(
    {
      kind: 'adjustment',
      basis: original.basis || null,
      distributorId: original.distributorId,
      earnerRole: original.earnerRole,
      sourceDistributorId: original.sourceDistributorId,
      superDistributorId: original.superDistributorId,
      merchantId: original.merchantId,
      paymentId: original.paymentId || null,
      subscriptionId: original.subscriptionId || null,
      planType: original.planType || null,
      salesAmount: 0,
      commissionRate: null,
      commissionAmount: value,
      totalEarning: value,
      status: 'approved',
      approvedAt: now,
      period: periodOf(now),
      adjustsCommissionId: original._id,
      approvalRequestId: requestId,
      notes: note ? String(note).slice(0, 500) : null,
      sourceKey: `adjustment:${requestId}`,
    },
    session
  );
}

/** What a line nets to after its reversals and adjustments. */
export async function netOf(lineId, session) {
  const rows = await Commission.aggregate([
    { $match: { $or: [{ _id: lineId }, { adjustsCommissionId: lineId }] } },
    { $group: { _id: null, total: { $sum: '$totalEarning' } } },
  ]).session(session || null);
  return round2(rows[0]?.total || 0);
}

/** Every successful retailer plan payment and licence-assigned plan without its lines (the backfill). */
export async function backfillCommissions({ dryRun = true, since = null } = {}) {
  const paymentQuery = { status: 'success', subscriptionId: { $ne: null }, ...(since ? { createdAt: { $gte: since } } : {}) };
  const payments = await Payment.find(paymentQuery).select('_id').lean();
  const licenceSubs = await Subscription.find({ ownerType: 'merchant', distributorId: { $ne: null }, ...(since ? { createdAt: { $gte: since } } : {}) })
    .select('_id')
    .lean();
  // Licence-assigned plans have no plan payment of their own.
  const paidSubs = new Set((await Payment.find({ status: 'success', subscriptionId: { $in: licenceSubs.map((s) => s._id) } }).select('subscriptionId').lean()).map((p) => key(p.subscriptionId)));
  const report = { payments: payments.length, licencePlans: 0, wouldCreate: 0, created: 0, skipped: {} };
  const count = (why) => (report.skipped[why] = (report.skipped[why] || 0) + 1);

  for (const p of payments) {
    if (dryRun) {
      const have = await Commission.countDocuments({ sourceKey: { $in: [`payment:${p._id}:direct`, `payment:${p._id}:override`] } });
      const preview = await previewPayment(p._id);
      if (preview.skipped) count(preview.skipped);
      else report.wouldCreate += Math.max(0, preview.lines - have);
    } else {
      const r = await recordPlanPaymentCommissions(p._id);
      if (r.skipped) count(r.skipped);
      else report.created += r.created;
    }
  }
  for (const s of licenceSubs) {
    if (paidSubs.has(key(s._id))) continue;
    report.licencePlans += 1;
    if (dryRun) {
      if (!(await Commission.exists({ sourceKey: `licence:${s._id}:override` }))) {
        const preview = await previewLicence(s._id);
        if (preview.skipped) count(preview.skipped);
        else report.wouldCreate += 1;
      }
    } else {
      const r = await recordLicenceOverride(s._id);
      if (r.skipped) count(r.skipped);
      else report.created += r.created;
    }
  }
  return report;
}

// Dry-run helpers: the same checks as the writers, without writing.
async function previewPayment(paymentId) {
  const payment = await Payment.findById(paymentId).lean();
  const [merchant, subscription] = await Promise.all([
    Account.findById(payment.merchantId).select('role parentId').lean(),
    Subscription.findById(payment.subscriptionId).select('ownerType').lean(),
  ]);
  const why = notCommissionable(payment, merchant, subscription);
  if (why) return { skipped: why };
  const distributor = await Account.findOne({ _id: payment.distributorId || merchant.parentId, role: 'Distributor' }).select('profile.commissionRate superDistributorId').lean();
  if (!distributor) return { skipped: 'No distributor' };
  const rate = distributor.profile?.commissionRate ?? (await getEffectiveDefaultCommissionRate());
  const legacy = await Commission.exists({ paymentId: payment._id, sourceKey: null });
  const sd = await networkOf(distributor);
  return { lines: (rate > 0 && !legacy ? 1 : 0) + (sd?.profile?.overrideCommissionRate > 0 ? 1 : 0) };
}

async function previewLicence(subscriptionId) {
  const sub = await Subscription.findById(subscriptionId).select('distributorId planType').lean();
  const distributor = await Account.findOne({ _id: sub.distributorId, role: 'Distributor' }).select('superDistributorId').lean();
  const sd = await networkOf(distributor);
  if (!sd || !(sd.profile?.overrideCommissionRate > 0)) return { skipped: 'No Super Distributor override rate' };
  return { lines: 1 };
}
