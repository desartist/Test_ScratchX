import mongoose from "mongoose";

/**
 * PlatformSettings — singleton document (always the first/only doc in the
 * collection) for the small set of platform-wide values that are genuinely
 * DB-configurable today. Deliberately narrow: things like GST rate and
 * subscription plan pricing are hardcoded across multiple checkout/payment
 * files (app/api/subscription/*) and are NOT included here, since editing a
 * single DB value would not actually change what merchants pay.
 */
const platformSettingsSchema = new mongoose.Schema(
  {
    defaultCommissionRate: { type: Number, default: null, min: 0, max: 100 },
    maintenanceMode: {
      enabled: { type: Boolean, default: false },
      message: { type: String, default: "" },
    },
    supportContacts: {
      salesEmail: { type: String, default: "grow@thescratchx.com" },
      supportEmail: { type: String, default: "support@thescratchx.com" },
    },
    // Super Distributor network: metric windows, target limits and scorecard weights
    // (lib/network/scorecardConfig.js has the defaults and the weight check).
    network: {
      activeWindowDays: { type: Number, default: 30, min: 1, max: 365 },
      renewalGraceDays: { type: Number, default: 15, min: 0, max: 90 },
      upcomingRenewalDays: { type: Number, default: 30, min: 1, max: 365 },
      // A paying retailer with no customer scans or Lucky Draw entries in this many days is "at risk".
      atRiskInactiveDays: { type: Number, default: 30, min: 7, max: 180 },
      // An escalated network ticket counts as handled in time if ScratchX resolves it within this many hours.
      escalationSlaHours: { type: Number, default: 48, min: 1, max: 720 },
      // Compliance score (P1 step 11): 100 minus these points.
      complianceFlagLow: { type: Number, default: 2, min: 0, max: 100 },
      complianceFlagMedium: { type: Number, default: 5, min: 0, max: 100 },
      complianceFlagHigh: { type: Number, default: 10, min: 0, max: 100 },
      compliancePolicyRejection: { type: Number, default: 5, min: 0, max: 100 },
      complianceDocumentRejected: { type: Number, default: 3, min: 0, max: 100 },
      // Revenue forecast (P1 step 14): chance (%) an open lead at each stage becomes a paying retailer.
      forecastNewLead: { type: Number, default: 5, min: 0, max: 100 },
      forecastContacted: { type: Number, default: 10, min: 0, max: 100 },
      forecastMeetingScheduled: { type: Number, default: 25, min: 0, max: 100 },
      forecastDemoCompleted: { type: Number, default: 40, min: 0, max: 100 },
      forecastProposalShared: { type: Number, default: 60, min: 0, max: 100 },
      forecastNegotiation: { type: Number, default: 75, min: 0, max: 100 },
      targetMaxMultiplier: { type: Number, default: 2, min: 1, max: 10 },
      defaultRenewalTarget: { type: Number, default: 85, min: 0, max: 100 },
      defaultActivationTarget: { type: Number, default: 75, min: 0, max: 100 },
      sdCanSeeSubordinateEarnings: { type: Boolean, default: false },
      sdScorecardWeights: { type: mongoose.Schema.Types.Mixed, default: null },
      distributorScorecardWeights: { type: mongoose.Schema.Types.Mixed, default: null },
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

export default mongoose.models.PlatformSettings ||
  mongoose.model("PlatformSettings", platformSettingsSchema);
