import mongoose from 'mongoose';

/**
 * An improvement plan a Super Distributor sets for one of their distributors (docs/super-distributor.md,
 * P1 step 9; spec KRA 03): goals with a target and due date, and regular check-ins. Each upcoming
 * check-in is a `check_in` task for the Super Distributor (models/taskModel.js); recording it on the
 * plan completes the task and schedules the next. lib/services/network/performanceService.js is the
 * only writer.
 */
export const PLAN_STATUSES = ['open', 'met', 'missed', 'closed'];
// Goals can track the same measures as targets (lib/network/scorecardConfig.js) or be free text.
export const PLAN_GOAL_METRICS = ['revenue', 'newPayingRetailers', 'activationRate', 'renewalRate', 'leadConversionRate', 'custom'];

const goalSchema = new mongoose.Schema({
  metric: { type: String, enum: PLAN_GOAL_METRICS, required: true },
  label: { type: String, required: true, trim: true, maxlength: 200 },
  target: { type: Number, default: null }, // null for a custom goal without a number
  dueDate: { type: Date, required: true },
  status: { type: String, enum: ['open', 'met', 'missed'], default: 'open' },
});

const checkInSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
  byName: { type: String, default: null },
  note: { type: String, trim: true, maxlength: 2000, required: true },
  progress: { type: Number, min: 0, max: 100, default: null }, // the Super Distributor's overall read, %
  // The measured goals' figures for the month at the check-in, for the record.
  actuals: { type: mongoose.Schema.Types.Mixed, default: {} },
});

const improvementPlanSchema = new mongoose.Schema(
  {
    distributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    reviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'PerformanceReview', default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    reason: { type: String, trim: true, maxlength: 3000, default: '' },
    goals: { type: [goalSchema], validate: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 10 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    checkInEveryDays: { type: Number, enum: [7, 14, 30], default: 14 },
    nextCheckInAt: { type: Date, default: null },
    checkIns: { type: [checkInSchema], default: [] },
    status: { type: String, enum: PLAN_STATUSES, default: 'open', index: true },
    closedAt: { type: Date, default: null },
    closeNote: { type: String, trim: true, maxlength: 2000, default: null },
    acknowledgedAt: { type: Date, default: null },
    distributorComment: { type: String, trim: true, maxlength: 2000, default: null },
  },
  { timestamps: true }
);

export default mongoose.models.ImprovementPlan || mongoose.model('ImprovementPlan', improvementPlanSchema);
