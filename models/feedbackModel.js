import mongoose from 'mongoose';

/**
 * Feedback and feature requests from Super Distributors and Distributors (docs/super-distributor.md,
 * P1 step 13; spec KRA 15). lib/services/network/feedbackService.js is the only writer.
 *   new → reviewing → planned → done | declined   (ScratchX moves it; the submitter is told)
 * Tagged with the submitter's region (when they have one) and a category.
 */
export const FEEDBACK_TYPES = ['feedback', 'feature_request'];
export const FEEDBACK_STATUSES = ['new', 'reviewing', 'planned', 'done', 'declined'];
export const FEEDBACK_CATEGORIES = ['campaigns', 'lucky_draw', 'leads', 'payments', 'retailer_onboarding', 'reports', 'mobile_app', 'support', 'other'];

const feedbackSchema = new mongoose.Schema(
  {
    submitterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    submitterRole: { type: String, enum: ['Super_Distributor', 'Distributor'], required: true },
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    regionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Region', default: null },
    regionName: { type: String, default: null },
    type: { type: String, enum: FEEDBACK_TYPES, required: true },
    category: { type: String, enum: FEEDBACK_CATEGORIES, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 5000 },
    status: { type: String, enum: FEEDBACK_STATUSES, default: 'new', index: true },
    // What ScratchX tells the submitter (shown to them).
    reply: { type: String, trim: true, maxlength: 2000, default: null },
    history: {
      type: [
        new mongoose.Schema(
          { from: String, to: String, byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' }, byName: String, note: String, at: { type: Date, default: Date.now } },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  { timestamps: true }
);

feedbackSchema.index({ status: 1, createdAt: -1 });

export default mongoose.models.Feedback || mongoose.model('Feedback', feedbackSchema);
