import mongoose from 'mongoose';

/**
 * How far a business got before activating the Lucky Draw add-on, for the admin's numbers. The first
 * time only, by business id: no codes, names or numbers. Everything after activating is already in the
 * activation, the ledger and the draws.
 */
const luckyDrawAddonEventSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    type: { type: String, enum: ['offer_viewed', 'activation_started'], required: true },
    at: { type: Date, required: true },
  },
  { versionKey: false },
);

luckyDrawAddonEventSchema.index({ merchantId: 1, type: 1 }, { unique: true });
luckyDrawAddonEventSchema.index({ type: 1 });

export default mongoose.models.LuckyDrawAddonEvent || mongoose.model('LuckyDrawAddonEvent', luckyDrawAddonEventSchema);
