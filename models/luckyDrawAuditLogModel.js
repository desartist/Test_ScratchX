import mongoose from 'mongoose';
import { AUDIT_ACTIONS } from '../lib/luckyDraw/constants.js';

/**
 * Append-only history of everything that matters in a Lucky Draw: draws, entry and winner status
 * changes, cancellations, suspensions and redraws. Nothing ever updates or deletes these rows.
 */
const luckyDrawAuditLogSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true, index: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    drawId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDraw', default: null },
    action: { type: String, enum: AUDIT_ACTIONS, required: true, index: true },
    actorAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    actorRole: { type: String, default: null },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    reason: { type: String, trim: true, maxlength: 300, default: null },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

luckyDrawAuditLogSchema.index({ createdAt: -1 });

export default mongoose.models.LuckyDrawAuditLog || mongoose.model('LuckyDrawAuditLog', luckyDrawAuditLogSchema);
