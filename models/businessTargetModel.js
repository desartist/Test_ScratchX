import mongoose from 'mongoose';
// Relative (not @/...) so scripts/sync-indexes.mjs can load this model under plain node.
import { TARGET_METRICS } from '../lib/network/scorecardConfig.js';

/**
 * A monthly target for one person on one metric. Super_Admin sets Super Distributor
 * targets; a Super Distributor sets their Distributors' targets within limits
 * (lib/services/network/targetService.js). Quarters roll up from months.
 */
const businessTargetSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    ownerRole: { type: String, enum: ['Super_Distributor', 'Distributor', 'Sales_Executive'], required: true },
    // The Super Distributor network the owner belongs to (for listing a network's targets).
    networkSuperDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/ }, // IST month, YYYY-MM
    metric: { type: String, enum: Object.keys(TARGET_METRICS), required: true },
    value: { type: Number, required: true, min: 0 },
    setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    setByRole: { type: String, required: true },
    status: { type: String, enum: ['active'], default: 'active' },
  },
  { timestamps: true }
);

businessTargetSchema.index({ ownerId: 1, period: 1, metric: 1 }, { unique: true });
businessTargetSchema.index({ networkSuperDistributorId: 1, period: 1 });

export default mongoose.models.BusinessTarget || mongoose.model('BusinessTarget', businessTargetSchema);
