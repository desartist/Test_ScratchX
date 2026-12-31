import mongoose from 'mongoose';

/** A business that activated the Lucky Draw add-on. One per business, ever: the free entries are given once. */
const luckyDrawActivationSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, unique: true },
    offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawOffer', required: true },
    offerVersion: { type: Number, required: true },
    termsVersion: { type: String, required: true },
    activatedAt: { type: Date, required: true },
    activatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  },
  { timestamps: true },
);

export default mongoose.models.LuckyDrawActivation || mongoose.model('LuckyDrawActivation', luckyDrawActivationSchema);
