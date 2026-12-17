import mongoose from 'mongoose';

/**
 * A territory: cities and/or pincodes inside one region, given to one Distributor.
 * No two active territories may share a city or pincode; AreaClaim enforces it.
 */
const citySchema = new mongoose.Schema(
  { state: { type: String, required: true }, name: { type: String, required: true, trim: true } },
  { _id: false }
);

const territorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    regionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Region', required: true, index: true },
    cities: { type: [citySchema], default: [] },
    pincodes: { type: [String], default: [] },
    // Null while the territory is planned but not yet given to anyone.
    distributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  },
  { timestamps: true }
);

export default mongoose.models.Territory || mongoose.model('Territory', territorySchema);
