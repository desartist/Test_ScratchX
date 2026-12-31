import mongoose from 'mongoose';

/**
 * The Lucky Draw add-on offer: when it can be activated, what is given free, and (once approved) the
 * price of more entries. The newest version is the current one. Nothing of this is written in code.
 */
const luckyDrawOfferSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true, min: 1, unique: true },
    opensAt: { type: Date, required: true },
    // Not included: an offer to 31 Mar closes at 1 Apr 00:00 India time.
    closesAt: { type: Date, required: true },
    freeEntries: { type: Number, required: true, min: 1 },
    // Calendar days in India, the activation day counted.
    freeDays: { type: Number, required: true, min: 1 },
    termsVersion: { type: String, required: true, trim: true },
    // Who saved this version in the admin; null when the setup script did.
    savedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    // Entries can only be bought while every one of these is set (approved).
    pricing: {
      ratePaise: { type: Number, default: null, min: 1 },
      taxPercent: { type: Number, default: null, min: 0 },
      quantities: { type: [Number], default: [] },
      paidDays: { type: Number, default: null, min: 1 },
    },
  },
  { timestamps: true },
);

luckyDrawOfferSchema.pre('validate', function () {
  if (this.opensAt && this.closesAt && this.closesAt <= this.opensAt) this.invalidate('closesAt', 'The offer must close after it opens');
});

export default mongoose.models.LuckyDrawOffer || mongoose.model('LuckyDrawOffer', luckyDrawOfferSchema);
