import mongoose from 'mongoose';

/**
 * The commission ledger (docs/super-distributor.md, P1 step 7). Written only by
 * lib/services/network/commissionLedger.js; a line is never edited after it is written —
 * corrections are new lines (a reversal when a payment is refunded, an adjustment when a
 * dispute is approved).
 *
 *   kind  direct      the retailer's distributor, % of the plan payment before GST
 *         override    the distributor's Super Distributor, % of the same amount (or of the
 *                     plan's list price before GST when the plan came from a licence)
 *         reversal    minus a line whose payment was refunded or rejected
 *         adjustment  ± from an approved COMMISSION_ADJUSTMENT request
 *   distributorId     WHO EARNS the line (a Distributor, or the Super Distributor for override
 *                     lines) — the field name predates Super Distributors; every existing reader
 *                     filters on it, so it keeps that meaning.
 */
export const COMMISSION_KINDS = ['direct', 'override', 'reversal', 'adjustment'];

const commissionSchema = new mongoose.Schema(
  {
    distributorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
      index: true,
    },
    // Not set for licence-based override lines (no payment) and some adjustments.
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
      index: true,
    },
    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
    },
    merchantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
    },
    salesAmount: { type: Number, required: true },
    commissionType: {
      type: String,
      enum: ['percentage', 'fixed'],
      default: 'percentage',
    },
    commissionRate: Number,
    commissionAmount: { type: Number, required: true },
    bonusAmount: { type: Number, default: 0 },
    totalEarning: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'paid'],
      default: 'pending',
      index: true,
    },
    approvedAt: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    paidAt: Date,
    // The payout holding this line (P1 step 8): set when a payout is built, cleared if it is
    // cancelled or fails; the line turns "paid" when the payout completes.
    payoutId: { type: mongoose.Schema.Types.ObjectId, ref: 'DistributorPayout', default: null, index: true },
    period: { type: String, index: true },
    notes: String,
    metadata: mongoose.Schema.Types.Mixed,

    // ── P1 step 7 ── (missing on any older line, which reads as a direct payment line)
    kind: { type: String, enum: COMMISSION_KINDS, default: 'direct' },
    basis: { type: String, enum: ['payment', 'licence_list_price', null], default: null },
    earnerRole: { type: String, default: null },
    sourceDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null }, // whose retailer it came from
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true }, // the network at the time
    planType: { type: String, default: null },
    adjustsCommissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Commission', default: null }, // reversal / adjustment target
    approvalRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalRequest', default: null },
    // One line per (source, earner, kind): "payment:<id>:direct", "licence:<subscriptionId>:override",
    // "reversal:<lineId>", "adjustment:<requestId>". A second write of the same key is refused.
    sourceKey: { type: String, default: null },
  },
  {
    timestamps: true,
    indexes: [
      { distributorId: 1, status: 1 },
      { distributorId: 1, period: 1 },
    ],
  }
);

commissionSchema.index({ distributorId: 1, status: 1 });
commissionSchema.index({ distributorId: 1, period: 1 });
commissionSchema.index({ sourceKey: 1 }, { unique: true, partialFilterExpression: { sourceKey: { $type: 'string' } } });

// Delete cached model to ensure schema changes are fresh (avoids stale
// schema surviving a Next.js dev hot-reload)
if (mongoose.models.Commission) {
  delete mongoose.models.Commission;
}

export default mongoose.model('Commission', commissionSchema);
