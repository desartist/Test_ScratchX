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

export default mongoose.models.LuckyDrawWinner || mongoose.model('LuckyDrawWinner', luckyDrawWinnerSchema);
