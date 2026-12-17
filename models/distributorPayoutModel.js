/**
 * Payouts (docs/super-distributor.md, P1 step 8): ScratchX paying a Distributor or Super
 * Distributor their approved commission. lib/services/network/payoutService.js is the only
 * writer. This RECORDS a payment made outside the app (bank transfer / UPI); nothing here
 * moves money.
 *
 *   draft → pending_approval → approved → processing → completed
 *   any step before completed → cancelled;  processing → failed → processing (retry) | cancelled
 *
 * A payout holds the approved, unpaid commission lines it was built from (Commission.payoutId
 * points back here). Cancelling or failing releases them; completing marks them paid.
 *
 * (The model name and collection are kept from an earlier, unused design that pointed at a
 * legacy Distributor collection; nothing read or wrote it.)
 */
import mongoose from 'mongoose';

export const PAYOUT_STATUSES = ['draft', 'pending_approval', 'approved', 'processing', 'completed', 'failed', 'cancelled'];
export const PAYOUT_METHODS = ['bank_transfer', 'upi'];

const historySchema = new mongoose.Schema(
  {
    from: { type: String, default: null },
    to: { type: String, required: true },
    byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    byName: { type: String, default: null },
    reason: { type: String, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const distributorPayoutSchema = new mongoose.Schema(
  {
    payoutId: { type: String, unique: true, required: true }, // PO-2K26-123456
    earnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    earnerRole: { type: String, enum: ['Distributor', 'Super_Distributor'], required: true },
    earnerName: { type: String, default: null },

    // What it pays: every approved, unpaid line up to and including this IST month (null = all).
    upToPeriod: { type: String, default: null },
    commissionsIncluded: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Commission' }],
    commissionCount: { type: Number, default: 0 },
    totalCommissions: { type: Number, required: true }, // direct + override lines
    adjustments: { type: Number, default: 0 }, // adjustment lines (±)
    reversals: { type: Number, default: 0 }, // reversal lines (−)
    payoutAmount: { type: Number, required: true }, // the net actually paid
    currency: { type: String, default: 'INR' },

    paymentMethod: { type: String, enum: [...PAYOUT_METHODS, null], default: null },
    // Snapshot of the earner's verified details when ScratchX approved it.
    bankDetails: {
      accountHolderName: String,
      accountNumber: String,
      ifscCode: String,
      bankName: String,
      upiId: String,
    },

    status: { type: String, enum: PAYOUT_STATUSES, default: 'draft', index: true },
    approvedAt: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    processedAt: Date,
    completedAt: Date,
    failedAt: Date,
    failureReason: String,
    cancelledAt: Date,
    utrNumber: { type: String, default: null }, // bank reference (UTR) or UPI reference, set on completion
    paymentReference: { type: String, default: null },

    notes: String,
    history: { type: [historySchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
  },
  { timestamps: true }
);

distributorPayoutSchema.index({ earnerId: 1, createdAt: -1 });
distributorPayoutSchema.index({ status: 1, createdAt: -1 });

if (mongoose.models.DistributorPayout) delete mongoose.models.DistributorPayout;
export default mongoose.model('DistributorPayout', distributorPayoutSchema);
