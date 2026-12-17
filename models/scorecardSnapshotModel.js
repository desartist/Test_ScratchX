import mongoose from 'mongoose';

/**
 * A month's scorecard, stored once the month is over (app/api/cron/network-scorecards),
 * with the targets and actuals that produced it. Gives the 6-month trend without
 * recomputing history, and keeps the score as it was even if targets change later.
 */
const scorecardSnapshotSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    ownerRole: { type: String, enum: ['Super_Distributor', 'Distributor'], required: true },
    networkSuperDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    score: { type: Number, default: null }, // null when nothing could be scored
    components: { type: mongoose.Schema.Types.Mixed, default: [] },
    inputs: { type: mongoose.Schema.Types.Mixed, default: {} },
    computedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

scorecardSnapshotSchema.index({ ownerId: 1, period: 1 }, { unique: true });

export default mongoose.models.ScorecardSnapshot || mongoose.model('ScorecardSnapshot', scorecardSnapshotSchema);
