// Lead display constants for the Leads list, the lead drawer and "My Leads". The stage
// list itself comes from lib/leadStages.js (shared with the model), so they can't drift.

export {
  LEAD_STATUSES,
  MANUAL_LEAD_STATUSES,
  OPEN_LEAD_STATUSES,
  CLOSED_LEAD_STATUSES,
  WON_LEAD_STATUSES,
  FUNNEL_LEAD_STATUSES,
} from "@/lib/leadStages";

export const LEAD_INTEREST_LEVELS = ["Low", "Medium", "High"];

export const STATUS_COLORS = {
  "New Lead": "#6b7280",
  Contacted: "#3b82f6",
  "Meeting Scheduled": "#8b5cf6",
  "Demo Completed": "#6d5df6",
  "Proposal Shared": "#0ea5e9",
  Negotiation: "#ef9e1b",
  Converted: "#10b981",
  Activated: "#047857",
  Lost: "#ef4444",
};

export const INTEREST_CLASS = {
  Low: "interestLow",
  Medium: "interestMedium",
  High: "interestHigh",
};
