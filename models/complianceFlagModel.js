import mongoose from 'mongoose';

/**
 * A compliance flag on a Distributor or Super Distributor (docs/super-distributor.md, P1 step 11;
 * spec KRA 17). lib/services/network/complianceService.js is the only writer.
 *  - auto: out_of_territory (a lead or retailer saved with a pincode in another distributor's
 *    territory, step 10) and expired_documents (an appointment that has ended);
 *  - manual: raised by the Super Distributor (on their distributors) or ScratchX (on anyone).
 * Only ScratchX resolves a flag. Open flags count against the network's Compliance score.
 */
export const FLAG_TYPES = ['out_of_territory', 'expired_documents', 'complaint', 'other'];
export const FLAG_SEVERITIES = ['low', 'medium', 'high'];

const complianceFlagSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true }, // who is flagged
    accountRole: { type: String, enum: ['Distributor', 'Super_Distributor'], required: true },
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true }, // the network
    type: { type: String, enum: FLAG_TYPES, required: true, index: true },
    severity: { type: String, enum: FLAG_SEVERITIES, required: true },
    source: { type: String, enum: ['auto', 'manual'], required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    details: { type: String, trim: true, maxlength: 3000, default: null },
    relatedType: { type: String, enum: ['Lead', 'Account', null], default: null },
    relatedId: { type: mongoose.Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    raisedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null }, // null = ScratchX (automatic)
    raisedByRole: { type: String, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    resolvedAt: { type: Date, default: null },
    resolutionNote: { type: String, trim: true, maxlength: 2000, default: null },
    // Automatic flags are raised once per cause (e.g. "oot:Lead:<id>:<pincode>").
    sourceKey: { type: String, default: null },
  },
  { timestamps: true }
);

complianceFlagSchema.index({ sourceKey: 1 }, { unique: true, partialFilterExpression: { sourceKey: { $type: 'string' } } });
complianceFlagSchema.index({ superDistributorId: 1, status: 1, createdAt: -1 });

export default mongoose.models.ComplianceFlag || mongoose.model('ComplianceFlag', complianceFlagSchema);
