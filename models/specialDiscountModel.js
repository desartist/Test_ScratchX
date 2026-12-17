import mongoose from 'mongoose';

/**
 * A one-off discount for one retailer's next plan purchase (docs/super-distributor.md, P1 step 12),
 * granted by an approved SPECIAL_DISCOUNT request. payment/create-order applies it to the
 * server's plan price (lib/services/network/specialDiscountService.js):
 *   active → (reserved by a checkout for 30 minutes) → used when that payment succeeds
 *   active → expired (validUntil passed) | revoked
 * One active discount per retailer at a time.
 */
const specialDiscountSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    kind: { type: String, enum: ['percent', 'amount'], required: true },
    value: { type: Number, required: true, min: 0.01 }, // % (≤ 90) or ₹ off the price before GST
    validUntil: { type: Date, required: true },
    status: { type: String, enum: ['active', 'used', 'revoked'], default: 'active', index: true },
    approvalRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalRequest', default: null },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    // A checkout holds it so two checkouts can't both use it; a hold older than 30 minutes lapses.
    reservedPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    reservedAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    amountOff: { type: Number, default: null }, // ₹ actually taken off, set when used
  },
  { timestamps: true }
);

export default mongoose.models.SpecialDiscount || mongoose.model('SpecialDiscount', specialDiscountSchema);
