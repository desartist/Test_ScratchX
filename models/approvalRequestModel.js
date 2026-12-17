import mongoose from 'mongoose';

/**
 * The central approval system (docs/super-distributor.md, section "Approvals").
 * Every Request / Recommend from a Super Distributor or Distributor is one of these;
 * only Super_Admin approves, and approving runs the change (lib/services/approvals).
 */
export const APPROVAL_STATUSES = [
  'draft',
  'submitted', // waiting for the reviewing Super Distributor (Distributor requests in an SD network)
  'under_review', // waiting for Super_Admin
  'changes_required',
  'approved', // decided; executing, or execution failed (executionError) and can be retried
  'rejected',
  'cancelled',
  'executed',
];

const historySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    from: { type: String, default: null },
    to: { type: String, required: true },
    byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    byName: { type: String, default: null },
    byRole: { type: String, default: null },
    note: { type: String, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const documentSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    name: { type: String, default: null },
    type: { type: String, default: null },
    status: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
    // ScratchX's check (P1 step 11).
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: null },
  },
  { _id: false }
);

const approvalRequestSchema = new mongoose.Schema(
  {
    requestNumber: { type: String, required: true, unique: true }, // APR-2K26-123456
    type: { type: String, required: true, index: true },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'draft', index: true },

    requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    requesterRole: { type: String, required: true },
    requesterName: { type: String, default: null },
    // The Super Distributor network the request belongs to (the requester's own, or null).
    networkSuperDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    // Intermediate reviewer: the Super Distributor of a requesting Distributor.
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    reviewerRecommendation: { type: String, enum: ['approve', 'reject', null], default: null },
    reviewerNote: { type: String, default: null },
    finalApproverRole: { type: String, default: 'Super_Admin' },

    subjectType: { type: String, default: null },
    subjectId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    subjectLabel: { type: String, default: null },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    // What the subject looked like when the request was submitted (shown as the diff).
    snapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    reason: { type: String, default: null },
    documents: { type: [documentSchema], default: [] },
    history: { type: [historySchema], default: [] },

    decisionNote: { type: String, default: null },
    // ScratchX rejected it as against policy; counts against the network's Compliance score (P1 step 11).
    rejectedForPolicy: { type: Boolean, default: false },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    decidedAt: { type: Date, default: null },
    executedAt: { type: Date, default: null },
    executionResult: { type: mongoose.Schema.Types.Mixed, default: null },
    executionError: { type: String, default: null },
  },
  { timestamps: true }
);

approvalRequestSchema.index({ status: 1, finalApproverRole: 1, createdAt: -1 });
approvalRequestSchema.index({ reviewerId: 1, status: 1 });
approvalRequestSchema.index({ requesterId: 1, createdAt: -1 });

export default mongoose.models.ApprovalRequest || mongoose.model('ApprovalRequest', approvalRequestSchema);
