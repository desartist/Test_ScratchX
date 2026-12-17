import mongoose from "mongoose";

/**
 * SupportTicket
 *
 * Platform support/requests tracked by the Super Admin team. Raised for a
 * retailer or distributor account (the "requester") — either logged by an
 * admin on the requester's behalf (phone/email/chat) or, in future, filed
 * directly by the requester once a self-service portal exists.
 *
 * Network tickets (docs/super-distributor.md, P1 step 6): a ticket raised by a Distributor
 * or Sales Executive in a Super Distributor's network starts at level "network" — the
 * Super Distributor replies, resolves it there or escalates it to ScratchX ("scratchx").
 * Everything else starts at "scratchx". lib/services/network/supportService.js is the
 * writer for network actions.
 */
export const TICKET_LEVELS = ["network", "scratchx"];
export const ESCALATION_TYPES = ["retailer", "technical", "financial"];
export const TICKET_PRIORITIES = ["Critical", "High", "Medium", "Low"];

const historySchema = new mongoose.Schema(
  {
    action: { type: String, required: true }, // created, replied, resolved, escalated, reopened, priority_requested, priority_accepted, priority_declined, status
    byId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    byName: { type: String, default: null },
    byRole: { type: String, default: null },
    note: { type: String, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);
const replySchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    authorName: { type: String, required: true },
    message: { type: String, required: true },
    isInternalNote: { type: Boolean, default: false },
    authorRole: { type: String, default: null },
  },
  { timestamps: true },
);

const supportTicketSchema = new mongoose.Schema(
  {
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
      index: true,
    },
    requesterRole: {
      type: String,
      enum: ["Merchant", "Distributor", "Sales_Executive", "Super_Distributor"],
      required: true,
    },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    category: {
      type: String,
      enum: ["Payment", "QR", "Campaign", "Scratch", "Subscription", "Account", "Technical", "Other"],
      default: "Other",
      index: true,
    },
    priority: {
      type: String,
      enum: ["Critical", "High", "Medium", "Low"],
      default: "Medium",
      index: true,
    },
    status: {
      type: String,
      enum: ["Open", "In Progress", "Waiting", "Resolved", "Closed"],
      default: "Open",
      index: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      default: null,
      index: true,
    },
    replies: [replySchema],
    resolvedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },

    // ── Network support (P1 step 6) ──
    distributorId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    networkSuperDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    level: { type: String, enum: TICKET_LEVELS, default: "scratchx", index: true },
    escalationType: { type: String, enum: [...ESCALATION_TYPES, null], default: null },
    escalatedAt: { type: Date, default: null },
    escalatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    resolvedByRole: { type: String, default: null },
    // A Super Distributor asks ScratchX to change the priority; ScratchX accepts or declines.
    priorityChangeRequested: {
      to: { type: String, enum: [...TICKET_PRIORITIES, null], default: null },
      reason: { type: String, default: null },
      byId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
      at: { type: Date, default: null },
      status: { type: String, enum: ["pending", "accepted", "declined", null], default: null },
      decidedAt: { type: Date, default: null },
    },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);

supportTicketSchema.index({ status: 1, priority: 1, createdAt: -1 });
supportTicketSchema.index({ requesterId: 1, createdAt: -1 });
supportTicketSchema.index({ networkSuperDistributorId: 1, level: 1, status: 1, createdAt: -1 });
supportTicketSchema.index({ distributorId: 1, createdAt: -1 });

export default mongoose.models.SupportTicket ||
  mongoose.model("SupportTicket", supportTicketSchema);
