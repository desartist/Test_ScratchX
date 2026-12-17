import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Account from "@/models/accountModel";
import Lead, { LEAD_STATUSES } from "@/models/leadModel";
import { WON_LEAD_STATUSES, CLOSED_LEAD_STATUSES, currentLeadStatus, expandLeadStatusFilter } from "@/lib/leadStages";
import { SALES_EXECUTIVE_ENABLED } from "@/lib/featureFlags";
import { auditNetworkWrite } from "@/lib/services/network/networkAudit";
import { checkTerritory } from "@/lib/services/network/territoryTools";
import { notifyLeadAssigned } from "@/lib/services/network/businessNotify";

const ALLOWED_ROLES = ["Super_Admin", "Distributor", "Sales_Executive"];

// Distributor sees only their own leads; Sales_Executive sees only leads
// assigned to them (never a colleague's, and never another distributor's
// network); Super_Admin can see across all distributors for oversight —
// same visibility rule already used for Retailers (merchants/route.js).
function scopeFor(account) {
  if (account.role === "Distributor") return { distributorId: account._id };
  if (account.role === "Sales_Executive") return { assignedTo: account._id };
  return {};
}

// GET /api/distributor/leads — list leads, scoped by role
export async function GET(request) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  if (!ALLOWED_ROLES.includes(account.role)) {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1"));
  const limit = Math.min(100, parseInt(searchParams.get("limit") ?? "20"));
  const search = searchParams.get("search") || "";
  const status = searchParams.get("status");
  const assignedTo = searchParams.get("assignedTo");
  const interestLevel = searchParams.get("interestLevel");
  const hasFollowUp = searchParams.get("hasFollowUp");
  const sortBy = searchParams.get("sortBy"); // "followUp" -> soonest next-follow-up first
  const skip = (page - 1) * limit;

  const baseScope = scopeFor(account);
  const query = { ...baseScope };
  // status: one stage, a comma-separated list, or "open" (every open stage, used by the
  // Follow-ups queue). Old stage names and leads not migrated yet both still match.
  if (status && status !== "all") {
    const statuses = status.split(",").map((s) => s.trim()).filter(Boolean);
    query.status = { $in: expandLeadStatusFilter(statuses) };
  }
  // Distributor/Admin may further filter by a specific exec; a Sales_Executive's
  // scope is already pinned to themselves above, so this filter is a no-op for them.
  if (account.role !== "Sales_Executive" && assignedTo && assignedTo !== "all") {
    query.assignedTo = assignedTo === "unassigned" ? null : assignedTo;
  }
  if (interestLevel && interestLevel !== "all") query.interestLevel = interestLevel;
  if (hasFollowUp === "true") query.nextFollowUpDate = { $ne: null };
  if (search) {
    query.$or = [
      { businessName: { $regex: search, $options: "i" } },
      { ownerName: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
      { email: { $regex: search, $options: "i" } },
      { city: { $regex: search, $options: "i" } },
    ];
  }

  const sortSpec = sortBy === "followUp" ? { nextFollowUpDate: 1 } : { createdAt: -1 };

  const [leads, total, statusCounts, followUpsPending] = await Promise.all([
    Lead.find(query)
      .select("-notes -timeline")
      .populate("assignedTo", "name email")
      .sort(sortSpec)
      .skip(skip)
      .limit(limit)
      .lean(),
    Lead.countDocuments(query),
    Lead.aggregate([
      { $match: baseScope },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Lead.countDocuments({ ...baseScope, status: { $nin: CLOSED_LEAD_STATUSES }, nextFollowUpDate: { $ne: null } }),
  ]);

  const countsByStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
  // Leads not migrated yet still carry old stage names; count them under the new stage.
  for (const row of statusCounts) {
    if (row._id) {
      const stage = currentLeadStatus(row._id);
      countsByStatus[stage] = (countsByStatus[stage] || 0) + row.count;
    }
  }
  const totalLeads = Object.values(countsByStatus).reduce((a, b) => a + b, 0);
  const converted = WON_LEAD_STATUSES.reduce((n, st) => n + (countsByStatus[st] || 0), 0);

  return Response.json(
    {
      success: true,
      leads: leads.map((l) => ({ ...l, status: currentLeadStatus(l.status) })),
      total,
      page,
      limit,
      metrics: {
        total: totalLeads,
        byStatus: countsByStatus,
        conversionRate: totalLeads > 0 ? Math.round((converted / totalLeads) * 100) : 0,
        // Open leads with a follow-up date (a date, not a stage, in the new pipeline).
        followUpsPending: followUpsPending,
        demosScheduled: countsByStatus["Meeting Scheduled"] || 0,
      },
    },
    { status: 200 },
  );
}

// POST /api/distributor/leads: a Distributor or Sales Executive adds a lead (Super_Admin for a named distributor).
export async function POST(request) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  // Distributors always create leads; Sales Executives too while that feature is on
  // (lib/featureFlags.js). Super_Admin may, for a named distributor.
  const creatorRoles = ["Distributor", "Super_Admin", ...(SALES_EXECUTIVE_ENABLED ? ["Sales_Executive"] : [])];
  if (!creatorRoles.includes(account.role)) {
    return Response.json(
      {
        success: false,
        error: "Your role can't create leads",
      },
      { status: 403 },
    );
  }

  const body = await request.json();
  const {
    businessName, ownerName, phone, email, businessCategory,
    city, state, territory, assignedTo, distributorId: bodyDistributorId,
    pincode, estimatedValue, source,
  } = body;

  if (!businessName || !ownerName || !phone) {
    return Response.json(
      { success: false, error: "Business name, owner name, and phone are required" },
      { status: 400 },
    );
  }

  // Sales_Executive: leads belong to their own distributor (parentId) and
  // default to self-assigned. A Distributor creating a lead owns it directly.
  // Super_Admin must specify which distributor this lead belongs to.
  let distributorId;
  let effectiveAssignedTo = assignedTo || null;
  if (account.role === "Sales_Executive") {
    distributorId = account.parentId;
    effectiveAssignedTo = assignedTo || account._id;
  } else if (account.role === "Distributor") {
    distributorId = account._id;
  } else {
    distributorId = bodyDistributorId;
  }
  if (!distributorId) {
    return Response.json({ success: false, error: "distributorId is required" }, { status: 400 });
  }

  if (effectiveAssignedTo) {
    const exec = await Account.findOne({
      _id: effectiveAssignedTo,
      role: "Sales_Executive",
      parentId: distributorId,
      status: { $ne: "deactivated" },
    }).select("_id");
    if (!exec) {
      return Response.json(
        { success: false, error: "Assigned sales executive not found under this distributor" },
        { status: 400 },
      );
    }
  }

  let lead;
  try {
    lead = await Lead.create({
      distributorId,
      businessName,
      ownerName,
      phone,
      email: email || null,
      businessCategory: businessCategory || null,
      city: city || null,
      state: state || null,
      territory: territory || null,
      pincode: pincode || null,
      estimatedValue: estimatedValue === undefined || estimatedValue === "" || estimatedValue === null ? null : Number(estimatedValue),
      source: source || null,
      assignedTo: effectiveAssignedTo,
      createdBy: account._id,
      timeline: [
        { event: "created", detail: "Lead created", actorId: account._id, actorName: account.name },
        ...(effectiveAssignedTo
          ? [{ event: "assigned", detail: "Assigned on creation", actorId: account._id, actorName: account.name }]
          : []),
      ],
    });
  } catch (err) {
    if (err?.name === "ValidationError") {
      return Response.json({ success: false, error: Object.values(err.errors)[0]?.message || "Check the lead details" }, { status: 400 });
    }
    throw err;
  }

  await auditNetworkWrite({ account, module: 'Leads', action: 'Created lead', request, targetType: 'Lead', targetId: lead._id, targetLabel: lead.businessName, after: { status: lead.status, assignedTo: lead.assignedTo || null } });
  // Assigned to someone else (a Sales Executive) on creation: they're told (P1 step 14).
  if (lead.assignedTo && String(lead.assignedTo) !== String(account._id)) {
    await notifyLeadAssigned({ _id: lead.assignedTo, role: "Sales_Executive" }, lead, account.name || account.email);
  }

  // Saved either way; a pincode in another distributor's territory comes back as a warning.
  const territoryWarningInfo = await checkTerritory({ pincode: lead.pincode, distributorId: lead.distributorId, subject: { type: 'Lead', id: lead._id, label: lead.businessName } });
  return Response.json({ success: true, lead, ...(territoryWarningInfo ? { territoryWarning: territoryWarningInfo } : {}) }, { status: 201 });
}
