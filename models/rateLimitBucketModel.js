import mongoose from 'mongoose';

/**
 * Fixed-window counters for rate limiting (lib/rateLimit.js). Stored in MongoDB
 * so the limits hold across serverless instances without Redis. Each bucket is
 * one key for one window; MongoDB deletes it once the window has passed.
 */
const rateLimitBucketSchema = new mongoose.Schema(
  {
    // "<key>:<window index>", e.g. "ld:verify:ip:1.2.3.4:5801234"
    _id: { type: String },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

rateLimitBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.RateLimitBucket || mongoose.model('RateLimitBucket', rateLimitBucketSchema);
