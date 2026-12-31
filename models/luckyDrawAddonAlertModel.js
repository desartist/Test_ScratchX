import mongoose from 'mongoose';

/**
 * An alert to a business about its Lucky Draw add-on: shown in the app and emailed. `key` says what it
 * was about ("used_80"…); one per business, so nothing is ever told twice, also with two jobs at once.
 */
const luckyDrawAddonAlertSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    key: { type: String, required: true },
    title: { type: String, required: true },
    lines: { type: [String], default: [] },
    path: { type: String, required: true },
    label: { type: String, required: true },
    // The email: waiting (to send or try again), sent, failed (given up), none (no address, or switched off).
    email: { type: String, enum: ['waiting', 'sent', 'failed', 'none'], default: 'waiting' },
    tries: { type: Number, default: 0 },
    nextTryAt: { type: Date, default: null },
  },
  { timestamps: true },
);

luckyDrawAddonAlertSchema.index({ merchantId: 1, key: 1 }, { unique: true });
luckyDrawAddonAlertSchema.index({ email: 1, nextTryAt: 1 });

export default mongoose.models.LuckyDrawAddonAlert || mongoose.model('LuckyDrawAddonAlert', luckyDrawAddonAlertSchema);
