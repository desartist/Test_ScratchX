import mongoose from "mongoose";

/** A claimed reward always carries the customer's name and mobile. */
function isClaimed() {
  return this.status === 'revealed' || this.status === 'redeemed';
}

const customerParticipationSchema = new mongoose.Schema(
  {
    // References
    campaign_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      required: [true, 'Campaign ID is required'],
      index: true
    },
    merchant_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: [true, 'Merchant ID is required'],
      index: true
    },
    store_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      required: [true, 'Store ID is required'],
      index: true
    },

    // Matched Store Information (from location validation)
    matched_store_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null
    },
    matched_store_name: {
      type: String,
      default: null,
      maxlength: [100, 'Store name cannot exceed 100 characters']
    },
    distance_from_store: {
      type: Number,
      default: 0,
      min: [0, 'Distance cannot be negative']
    },

    scratch_card_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScratchCardRecord',
      default: null,
      // Optional: Set after ScratchCardRecord is created to avoid circular dependency
      index: true
    },
    reward_id: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    range_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Range',
      required: [true, 'Range ID is required']
    },

    // Customer Information — given when the customer CLAIMS the reward, after scratching
    // (bill range → pick a card → scratch → claim with name + mobile). Until then a play has
    // no name or mobile; a claimed reward (status revealed/redeemed) always has both.
    customer_name: {
      type: String,
      required: [isClaimed, 'Customer name is required'],
      maxlength: [100, 'Name cannot exceed 100 characters'],
      trim: true,
      default: null
    },
    customer_mobile: {
      type: String,
      required: [isClaimed, 'Mobile number is required'],
      match: [/^[0-9]{10}$/, 'Mobile must be 10 digits'],
      index: true,
      default: null
    },
    customer_email: {
      type: String,
      maxlength: [100, 'Email cannot exceed 100 characters'],
      trim: true,
      lowercase: true
    },
    customer_consent: {
      type: Boolean,
      required: [true, 'Consent is required'],
      default: false
    },

    // The browser that played (random id in the httpOnly sx_device cookie). One play per device
    // per campaign every 15 minutes, and only that device can claim the reward.
    device_id: {
      type: String,
      default: null,
      index: true
    },
    // Set when the customer claims: when, and the Reward ID they show at the counter (SX-123456).
    claimed_at: {
      type: Date,
      default: null
    },
    reward_code: {
      type: String,
      default: null
    },

    // Transaction Details
    bill_amount: {
      type: Number,
      required: [true, 'Bill amount is required'],
      min: [0, 'Bill amount cannot be negative']
    },

    // Location Data — optional because wholesale-business campaigns bypass
    // location validation entirely (no GPS is captured from the customer).
    customer_latitude: {
      type: Number,
      default: null,
      min: [-90, 'Latitude must be between -90 and 90'],
      max: [90, 'Latitude must be between -90 and 90']
    },
    customer_longitude: {
      type: Number,
      default: null,
      min: [-180, 'Longitude must be between -180 and 180'],
      max: [180, 'Longitude must be between -180 and 180']
    },
    // Where customer_latitude/longitude came from: 'gps' (the browser, with
    // permission) or 'ip' (approximate, city-level, from the request's IP —
    // used while the GPS popup is switched off, lib/featureFlags.js).
    location_source: {
      type: String,
      enum: ['gps', 'ip', null],
      default: null
    },
    // e.g. "Gurugram, HR, IN" for an IP-based location.
    location_city: {
      type: String,
      default: null
    },
    distance_from_store_meters: {
      type: Number,
      default: 0,
      min: [0, 'Distance cannot be negative']
    },

    // True when this mobile number already has a prior participation in this
    // campaign (i.e. this is a returning customer, past cooldown).
    is_repeat_customer: {
      type: Boolean,
      default: false,
      index: true
    },

    // Which Store_Manager/Store_Staff this scan is attributed to, when the
    // customer scanned that team member's own personalized QR code (see
    // CampaignQrStudio's optional "attribute to team member" picker). Null
    // for the default, unattributed campaign QR — this field is purely
    // additive and never required.
    handled_by_staff_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      default: null,
      index: true
    },

    // Status Tracking
    status: {
      type: String,
      enum: {
        values: ['initiated', 'verified', 'scratched', 'revealed', 'redeemed', 'expired', 'failed'],
        message: 'Invalid status'
      },
      default: 'initiated',
      index: true
    },

    // Timestamps for expiry logic
    generated_at: {
      type: Date,
      default: Date.now
    },
    revealed_at: {
      type: Date,
      default: null
    },
    redeemed_at: {
      type: Date,
      default: null
    },
    expires_at: {
      type: Date,
      default: null,
      index: true
    },
    reward_claim_expires_at: {
      type: Date,
      default: null,
      index: true
    }
  },
  {
    timestamps: true
  }
);

// Indexes for efficient queries
customerParticipationSchema.index({ campaign_id: 1, device_id: 1, createdAt: -1 });
customerParticipationSchema.index(
  { campaign_id: 1, reward_code: 1 },
  { unique: true, partialFilterExpression: { reward_code: { $type: 'string' } } }
);
customerParticipationSchema.index({ campaign_id: 1, createdAt: -1 });
customerParticipationSchema.index({ merchant_id: 1, createdAt: -1 });
customerParticipationSchema.index({ store_id: 1, createdAt: -1 });
customerParticipationSchema.index({ customer_mobile: 1, campaign_id: 1 });
customerParticipationSchema.index({ status: 1, expires_at: 1 });
customerParticipationSchema.index({ campaign_id: 1, status: 1, createdAt: -1 });

// ── Unclaimed plays stay out of every customer list and count ─────────────────
// A play has no name or mobile until the customer claims the reward, so by default every
// find / count / distinct / aggregate on this model only sees CLAIMED participations
// (customer_mobile set): the merchant, admin and distributor screens list and count real
// customers only. Campaign counters (used_scratch_cards, tracking.qrCodesScanned) still count
// every play. The customer-flow routes opt in with .setOptions({ includeUnclaimed: true }) /
// .option({ includeUnclaimed: true }) for aggregates. Same pattern as Campaign's isDeleted.
function excludeUnclaimed() {
  if (this.getOptions().includeUnclaimed) return;
  if (Object.prototype.hasOwnProperty.call(this.getFilter(), 'customer_mobile')) return;
  this.where({ customer_mobile: { $ne: null } });
}
customerParticipationSchema.pre(['find', 'findOne', 'findOneAndUpdate', 'countDocuments', 'distinct'], excludeUnclaimed);
customerParticipationSchema.pre('aggregate', function () {
  if (this.options?.includeUnclaimed) return;
  const pipeline = this.pipeline();
  const match = { $match: { customer_mobile: { $ne: null } } };
  const first = pipeline[0] || {};
  if (first.$geoNear || first.$search || first.$searchMeta || first.$vectorSearch) {
    pipeline.splice(1, 0, match);
  } else {
    pipeline.unshift(match);
  }
});

export default mongoose.models.CustomerParticipation ||
  mongoose.model("CustomerParticipation", customerParticipationSchema);
