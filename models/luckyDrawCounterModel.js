import mongoose from 'mongoose';

/**
 * Atomic sequences for Lucky Draw ids, e.g. _id "entry:2026" → the last number
 * used in LD-2026-000123. One document per sequence; $inc keeps them unique.
 */
const luckyDrawCounterSchema = new mongoose.Schema(
  {
    _id: { type: String },
    seq: { type: Number, default: 0 },
  },
  { versionKey: false },
);

export default mongoose.models.LuckyDrawCounter || mongoose.model('LuckyDrawCounter', luckyDrawCounterSchema);
