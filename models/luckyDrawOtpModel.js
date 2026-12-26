import mongoose from 'mongoose';

/**
 * One-time codes for Lucky Draw entries. Only a keyed hash of the code is stored
 * (lib/luckyDraw/tokens.js hashSecret), never the code itself.
 *
 *   kind 'store'   a staff member generated it for the printed QR at one store:
 *                  6 digits, 60 seconds, one customer. Bound to campaignId + storeId.
 *   kind 'email'   sent to the customer's email to verify the entry:
 *                  6 digits, 5 minutes, limited attempts. Bound to campaignId + phone + email.
 *   kind 'whatsapp' sent to the customer's WhatsApp by Voixt (lib/whatsapp/voixt.js), which makes
 *                  and checks the code; we keep only its otp_id (providerRef). Bound to campaignId + phone.
 */
const luckyDrawOtpSchema = new mongoose.Schema(
  {
    // 'mobile' is kept only so older documents still validate; new customer codes are 'email'.
    kind: { type: String, enum: ['store', 'email', 'mobile', 'whatsapp'], required: true },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    phone: { type: String, default: null },
    // The address an 'email' code was sent to; the code only works with this address.
    email: { type: String, default: null },
    codeHash: {
      type: String,
      required: function () {
        return this.kind !== 'whatsapp';
      },
    },
    // Voixt's otp_id for a 'whatsapp' code.
    providerRef: { type: String, default: null },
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
