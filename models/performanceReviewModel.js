import mongoose from 'mongoose';

/**
 * A Super Distributor's review of one of their distributors for a month (docs/super-distributor.md,
 * P1 step 9; spec KRA 03). lib/services/network/performanceService.js is the only writer.
 *   draft (the Super Distributor edits) → shared (the distributor sees it; locked) → acknowledged
 * The month's scorecard is copied in when the review is created/refreshed, so it reads the same later.
 */
export const REVIEW_OUTCOMES = ['exceeds', 'meets', 'needs_improvement', 'unsatisfactory'];
export const REVIEW_STATUSES = ['draft', 'shared', 'acknowledged'];

const performanceReviewSchema = new mongoose.Schema(
  {
    distributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ }, // IST month
    scorecard: {
      score: { type: Number, default: null },
      renormalised: { type: Boolean, default: false },
      components: { type: [mongoose.Schema.Types.Mixed], default: [] },
      takenAt: { type: Date, default: null },
    },
    strengths: { type: String, trim: true, maxlength: 3000, default: '' },
    concerns: { type: String, trim: true, maxlength: 3000, default: '' },
    outcome: { type: String, enum: [...REVIEW_OUTCOMES, null], default: null },
    status: { type: String, enum: REVIEW_STATUSES, default: 'draft', index: true },
    sharedAt: { type: Date, default: null },
    acknowledgedAt: { type: Date, default: null },
    distributorComment: { type: String, trim: true, maxlength: 2000, default: null },
  },
  { timestamps: true }
);

// One review per distributor per month.
performanceReviewSchema.index({ distributorId: 1, period: 1 }, { unique: true });

export default mongoose.models.PerformanceReview || mongoose.model('PerformanceReview', performanceReviewSchema);
