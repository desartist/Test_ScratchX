import mongoose from 'mongoose';
import { WINNER_STATUSES, WINNER_WORKFLOW_STATUSES } from '../lib/luckyDraw/constants.js';

const luckyDrawWinnerSchema = new mongoose.Schema(
  {
    drawId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDraw', required: true, index: true },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    rank: { type: Number, required: true, min: 1 },
    entryId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawEntry', required: true },
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, required: true },
    customerEmail: { type: String, trim: true, lowercase: true, default: null },
    prizeDescription: { type: String, required: true, trim: true },
    prizeValue: { type: Number, default: 0, min: 0 },
    claimCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    status: { type: String, enum: WINNER_STATUSES, default: 'pending' },
    // Live reveal: picked but not revealed yet. Hidden winners are not texted, listed or redeemable
    // until the owner reveals their prize, so nothing gives the result away early.
    hiddenUntilReveal: { type: Boolean, default: false },
    notifiedAt: { type: Date },
    // Physical draws picked one at a time: which slot of the draw's pick plan this winner fills, and
    // until when the owner can still undo the pick (the winner is not messaged before then).
    slotIndex: { type: Number, default: undefined, min: 0 },
    undoUntil: { type: Date, default: null },
    // The customer's prize link (physical draws picked from slips). Only a hash of the secret link is
    // stored. The first phone that opens it and confirms the mobile's last 4 digits is locked in.
    claimLinkHash: { type: String, default: null },
    claimLinkIssuedAt: { type: Date, default: null },
    claimDeviceHash: { type: String, default: null },
    claimDeviceLockedAt: { type: Date, default: null },
    verifyFailures: { type: Number, default: 0 },
    // WhatsApp code for opening the prize link (Voixt's otp_id), when it was sent, and whether sending
    // failed so the page fell back to the last-4-digits check.
    claimOtpRef: { type: String, default: null },
    claimOtpSentAt: { type: Date, default: null },
    claimOtpFallback: { type: Boolean, default: false },
    verifyLockedUntil: { type: Date, default: null },
    termsAcceptedAt: { type: Date, default: null },
    claimedAt: { type: Date, default: null },
    // Short lock while a message is being sent, so two passes never message the same winner twice.
    notifyLockUntil: { type: Date, default: null },
    redeemedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    redeemedAtStoreId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
    redeemedAt: { type: Date },
    expiresAt: { type: Date, required: true },
    // Replacement (admin-approved redraw): the replaced winner keeps its record, marked superseded.
    replacesWinnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawWinner', default: null },
    supersededAt: { type: Date, default: null },
    supersededByWinnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawWinner', default: null },
    // Copied from the winning entry so the winners list shows them without a lookup.
    entryCode: { type: String, default: null },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    storeName: { type: String, default: null },
    // The owner's follow-up with the winner (see WINNER_WORKFLOW_STATUSES), with every change kept.
    workflowStatus: { type: String, enum: WINNER_WORKFLOW_STATUSES, default: 'selected' },
    workflowHistory: {
      type: [
        new mongoose.Schema(
          {
            status: { type: String, enum: WINNER_WORKFLOW_STATUSES, required: true },
            note: { type: String, trim: true, maxlength: 300, default: '' },
            at: { type: Date, required: true },
            byAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

luckyDrawWinnerSchema.index({ campaignId: 1, customerPhone: 1 });
luckyDrawWinnerSchema.index({ status: 1, expiresAt: 1 });
// One-at-a-time picks: each slot is filled once, and one customer wins one prize per draw.
luckyDrawWinnerSchema.index(
  { drawId: 1, slotIndex: 1 },
  { unique: true, partialFilterExpression: { slotIndex: { $type: 'number' } }, name: 'one_winner_per_pick_slot' },
);
luckyDrawWinnerSchema.index(
  { claimLinkHash: 1 },
  { unique: true, partialFilterExpression: { claimLinkHash: { $type: 'string' } }, name: 'claim_link' },
);
luckyDrawWinnerSchema.index(
  { drawId: 1, customerPhone: 1 },
  { unique: true, partialFilterExpression: { slotIndex: { $type: 'number' } }, name: 'one_pick_per_customer' },
);

export default mongoose.models.LuckyDrawWinner || mongoose.model('LuckyDrawWinner', luckyDrawWinnerSchema);
