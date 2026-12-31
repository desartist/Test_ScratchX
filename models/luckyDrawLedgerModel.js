import mongoose from 'mongoose';

/** Every change to a business's Lucky Draw entries. Lines are only ever added, never changed. */
const luckyDrawLedgerSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    lotId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCreditLot', required: true },
    // granted: the lot was given. used: one saved entry.
    type: { type: String, enum: ['granted', 'used'], required: true },
    delta: { type: Number, required: true },
    entryId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawEntry', default: null },
    at: { type: Date, required: true },
  },
  { timestamps: false, versionKey: false },
);

// A lot is granted once, and an entry is counted once.
luckyDrawLedgerSchema.index({ lotId: 1, type: 1, entryId: 1 }, { unique: true });
luckyDrawLedgerSchema.index({ merchantId: 1, at: -1 });

export default mongoose.models.LuckyDrawLedger || mongoose.model('LuckyDrawLedger', luckyDrawLedgerSchema);
