import mongoose from 'mongoose';

/**
 * One-time codes for Lucky Draw entries. Only a keyed hash of the code is stored
 * (lib/luckyDraw/tokens.js hashSecret), never the code itself.
 *
 *   kind 'store'   a staff member generated it for the printed QR at one store:
 *                  6 digits, 60 seconds, one customer. Bound to campaignId + storeId.
 *   kind 'mobile'  sent by SMS to the customer's mobile to prove the number is theirs:
 *                  6 digits, 5 minutes, limited attempts. Bound to campaignId + phone.
 */
const luckyDrawOtpSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['store', 'mobile'], required: true },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    phone: { type: String, default: null },
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    createdByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  },
  { timestamps: true },
);

// Store codes are looked up by their hash, mobile codes by the number they were sent to.
luckyDrawOtpSchema.index({ kind: 1, campaignId: 1, storeId: 1, codeHash: 1 });
luckyDrawOtpSchema.index({ kind: 1, campaignId: 1, phone: 1, createdAt: -1 });
// Kept for an hour after expiry (so a reused code still reads as "used"), then deleted by MongoDB.
luckyDrawOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export default mongoose.models.LuckyDrawOtp || mongoose.model('LuckyDrawOtp', luckyDrawOtpSchema);
