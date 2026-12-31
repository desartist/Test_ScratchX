import mongoose from 'mongoose';

/**
 * Lucky Draw entries a business can still use, in lots: the free ones of the activation, and later the
 * ones it buys. One saved entry takes one from a lot. `remaining` never goes below zero, and an
 * expired lot can't be used. Every change is also a line in the ledger (luckyDrawLedgerModel).
 */
const luckyDrawCreditLotSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    kind: { type: String, enum: ['free', 'paid'], required: true },
    quantity: { type: Number, required: true, min: 1 },
    remaining: { type: Number, required: true, min: 0 },
    // The first moment it can no longer be used.
    expiresAt: { type: Date, required: true },
    // What it came from ("activation:<id>" or "order:<id>"): one lot each, however often it is tried.
    source: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);

luckyDrawCreditLotSchema.index({ merchantId: 1, expiresAt: 1 });

export default mongoose.models.LuckyDrawCreditLot || mongoose.model('LuckyDrawCreditLot', luckyDrawCreditLotSchema);
