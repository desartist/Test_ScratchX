import mongoose from 'mongoose';

/**
 * One row per state, district, city or pincode held by an ACTIVE region or territory.
 * The unique (kind, value) index is what makes overlaps impossible: two active
 * regions can't both hold Karnataka, and two active territories can't both hold
 * 560001. Rows are added and removed only by lib/services/network/territoryService.js,
 * together with the region or territory they belong to.
 *
 * value is normalised: state -> "karnataka"; district/city -> "karnataka|mysuru";
 * pincode -> "560001".
 */
const areaClaimSchema = new mongoose.Schema(
  {
    kind: {
      type: String,
      enum: ['region_state', 'region_district', 'territory_city', 'territory_pincode'],
      required: true,
    },
    value: { type: String, required: true },
    ownerType: { type: String, enum: ['Region', 'Territory'], required: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    regionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Region', required: true },
  },
  { timestamps: true }
);

areaClaimSchema.index({ kind: 1, value: 1 }, { unique: true });

export default mongoose.models.AreaClaim || mongoose.model('AreaClaim', areaClaimSchema);
