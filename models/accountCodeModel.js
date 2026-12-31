import mongoose from 'mongoose';

/**
 * A 6-digit code sent to a signed-in account's mobile for one purpose (lib/services/accountCodeService).
 * Never the code itself: Voixt makes and checks WhatsApp codes, and only a keyed hash is kept once it
 * was right (or of a local code), so the same person can press the button again.
 */
const accountCodeSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    purpose: { type: String, enum: ['lucky_draw_activation', 'phone_change'], required: true },
    // What it was asked for, e.g. the offer version: a code for one thing is no good for another.
    reference: { type: String, default: '' },
    phone: { type: String, required: true },
    // The browser that asked, hashed.
    sessionHash: { type: String, required: true },
    // Voixt's id; null for a local code (Demo Mode, or development without WhatsApp).
    providerRef: { type: String, default: null },
    codeHash: { type: String, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

accountCodeSchema.index({ accountId: 1, purpose: 1, createdAt: -1 });
// Deleted by MongoDB an hour after it expired.
accountCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export default mongoose.models.AccountCode || mongoose.model('AccountCode', accountCodeSchema);
