import mongoose from 'mongoose';

/**
 * A region: a set of states (or districts) given to one Super Distributor.
 * Overlap with other active regions is blocked by AreaClaim (models/areaClaimModel.js),
 * written by lib/services/network/territoryService.js, the only writer.
 */
const districtSchema = new mongoose.Schema(
  { state: { type: String, required: true }, name: { type: String, required: true, trim: true } },
  { _id: false }
);

const regionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    states: { type: [String], default: [] },
    districts: { type: [districtSchema], default: [] },
    // One Super Distributor per region, one region per Super Distributor.
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
    // Set by the GRANT_EXCLUSIVITY approval (P1).
    exclusive: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  },
  { timestamps: true }
);

regionSchema.index(
  { superDistributorId: 1 },
  { unique: true, partialFilterExpression: { superDistributorId: { $type: 'objectId' } } }
);

export default mongoose.models.Region || mongoose.model('Region', regionSchema);
