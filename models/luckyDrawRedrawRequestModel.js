import mongoose from 'mongoose';
import { REDRAW_REQUEST_STATUSES } from '../lib/luckyDraw/constants.js';

/**
 * A store owner asks for a rejected or unreachable winner to be replaced; a Super Admin approves
 * (a replacement is drawn) or declines. One open request per winner.
 */
const luckyDrawRedrawRequestSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true, index: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    drawId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDraw', required: true },
    winnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawWinner', required: true },
    reason: { type: String, trim: true, required: true, maxlength: 300 },
    status: { type: String, enum: REDRAW_REQUEST_STATUSES, default: 'pending', index: true },
    requestedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    decidedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 300, default: null },
    replacementWinnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawWinner', default: null },
  },
  { timestamps: true },
);

// At most one open request per winner.
luckyDrawRedrawRequestSchema.index({ winnerId: 1 }, { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_open_request_per_winner' });

export default mongoose.models.LuckyDrawRedrawRequest || mongoose.model('LuckyDrawRedrawRequest', luckyDrawRedrawRequestSchema);
