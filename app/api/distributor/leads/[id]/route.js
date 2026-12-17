import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Account from "@/models/accountModel";
import Lead, { LEAD_INTEREST_LEVELS } from "@/models/leadModel";
import { MANUAL_LEAD_STATUSES, WON_LEAD_STATUSES, LOST_NOT_INTERESTED, currentLeadStatus } from "@/lib/leadStages";
import { auditNetworkWrite } from "@/lib/services/network/networkAudit";
import { syncLeadFollowUp, reassignLeadFollowUp } from "@/lib/services/network/taskService";
import { checkTerritory } from "@/lib/services/network/territoryTools";
import { notifyLeadAssigned } from "@/lib/services/network/businessNotify";

const ALLOWED_ROLES = ["Super_Admin", "Distributor", "Sales_Executive"];

function checkAllowed(account) {
  if (!ALLOWED_ROLES.includes(account.role)) {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  return null;
}

function scopedQuery(id, account) {
  const query = { _id: id };
  if (account.role === "Distributor") query.distributorId = account._id;
  if (account.role === "Sales_Executive") query.assignedTo = account._id;
  return query;
}

async function findScopedLead(id, account) {
  return Lead.findOne(scopedQuery(id, account))
    .populate("assignedTo", "name email")
    .populate("convertedRetailerId", "name email profile.storeName")
    .populate("notes.authorId", "name")
    .populate("timeline.actorId", "name");
}

// GET /api/distributor/leads/[id] — lead detail (summary + notes + timeline)
export async function GET(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const denied = checkAllowed(account);
  if (denied) return denied;

  const { id } = await params;
  const lead = await findScopedLead(id, account);
  if (!lead) {
    return Response.json({ success: false, error: "Lead not found" }, { status: 404 });
  }

  // Leads not migrated yet are shown under their new stage.
  return Response.json({ success: true, lead: { ...lead.toObject(), status: currentLeadStatus(lead.status) } }, { status: 200 });
}

// PATCH /api/distributor/leads/[id] — update status/assignment/interest/demo/follow-up/lost reason
export async function PATCH(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const denied = checkAllowed(account);
  if (denied) return denied;

  const { id } = await params;
  const lead = await Lead.findOne(scopedQuery(id, account));
  if (!lead) {
    return Response.json({ success: false, error: "Lead not found" }, { status: 404 });
  }

  const body = await request.json();
  const {
    status, assignedTo, interestLevel, demoDate, nextFollowUpDate, lostReason,
    businessName, ownerName, phone, email, businessCategory, city, state, territory,
    pincode, estimatedValue, source,
  } = body;

  // Reassignment is a Distributor/Admin-only action — a Sales_Executive
  // could otherwise route a lead to a colleague to dodge tracking.
  if (assignedTo !== undefined && account.role === "Sales_Executive") {
    return Response.json(
      { success: false, error: "Only your distributor can reassign a lead" },
      { status: 403 },
    );
  }

  // For the lead's follow-up task (lib/services/network/taskService.js).
  const statusBefore = currentLeadStatus(lead.status);
  const assigneeBefore = String(lead.assignedTo || "");

  const timelineAdds = [];

  // Old stage names (from a page loaded before the pipeline changed) are translated.
  const nextStatus = status !== undefined ? currentLeadStatus(status) : undefined;
  if (nextStatus !== undefined && nextStatus !== currentLeadStatus(lead.status)) {
    // Converted comes from the convert action and Activated is automatic; neither is picked by hand.
    if (!MANUAL_LEAD_STATUSES.includes(nextStatus)) {
      return Response.json({ success: false, error: "Choose one of the pipeline stages" }, { status: 400 });
    }
    if (WON_LEAD_STATUSES.includes(currentLeadStatus(lead.status))) {
      return Response.json({ success: false, error: "This lead is already a retailer" }, { status: 409 });
    }
    if (nextStatus === "Lost") {
      const reason = (lostReason || (status === "Not Interested" ? LOST_NOT_INTERESTED : "")).trim();
      if (!reason) {
        return Response.json({ success: false, error: "Give a reason the lead was lost" }, { status: 400 });
      }
      lead.lostReason = reason;
      timelineAdds.push({ event: "lost", detail: reason, actorId: account._id, actorName: account.name });
    } else {
      lead.lostReason = null;
    }
    lead.status = nextStatus;
    timelineAdds.push({
      event: "status_changed",
      detail: nextStatus,
      actorId: account._id,
      actorName: account.name,
    });
  }

  if (assignedTo !== undefined) {
    if (assignedTo === null) {
      lead.assignedTo = null;
    } else {
      const exec = await Account.findOne({
        _id: assignedTo,
        role: "Sales_Executive",
        parentId: lead.distributorId,
        status: { $ne: "deactivated" },
      }).select("_id name");
      if (!exec) {
        return Response.json(
          { success: false, error: "Assigned sales executive not found under this distributor" },
          { status: 400 },
        );
      }
      lead.assignedTo = exec._id;
      timelineAdds.push({
        event: "assigned",
        detail: exec.name,
        actorId: account._id,
        actorName: account.name,
      });
    }
  }

  if (interestLevel !== undefined) {
    if (interestLevel !== null && !LEAD_INTEREST_LEVELS.includes(interestLevel)) {
      return Response.json({ success: false, error: "Invalid interest level" }, { status: 400 });
    }
    lead.interestLevel = interestLevel;
  }

  if (demoDate !== undefined) {
    lead.demoDate = demoDate ? new Date(demoDate) : null;
    if (demoDate) {
      timelineAdds.push({
        event: "demo_scheduled",
        detail: new Date(demoDate).toLocaleString("en-IN"),
        actorId: account._id,
        actorName: account.name,
      });
    }
  }

  if (nextFollowUpDate !== undefined) {
    lead.nextFollowUpDate = nextFollowUpDate ? new Date(nextFollowUpDate) : null;
    if (nextFollowUpDate) {
      timelineAdds.push({
        event: "follow_up_set",
        detail: new Date(nextFollowUpDate).toLocaleString("en-IN"),
        actorId: account._id,
        actorName: account.name,
      });
    }
  }

  // Simple field edits — no timeline noise for these.
  if (businessName !== undefined) lead.businessName = businessName;
  if (ownerName !== undefined) lead.ownerName = ownerName;
  if (phone !== undefined) lead.phone = phone;
  if (email !== undefined) lead.email = email;
  if (businessCategory !== undefined) lead.businessCategory = businessCategory;
  if (city !== undefined) lead.city = city;
  if (state !== undefined) lead.state = state;
  if (pincode !== undefined) lead.pincode = pincode || null;
  if (estimatedValue !== undefined) lead.estimatedValue = estimatedValue === "" || estimatedValue === null ? null : Number(estimatedValue);
  if (source !== undefined) lead.source = source || null;
  if (territory !== undefined) lead.territory = territory;

  if (timelineAdds.length) {
    lead.timeline.push(...timelineAdds);
  }

  try {
    await lead.save();
  } catch (err) {
    if (err?.name === "ValidationError") {
      return Response.json({ success: false, error: Object.values(err.errors)[0]?.message || "Check the lead details" }, { status: 400 });
    }
    throw err;
  }

  // A stage change is logged activity: it completes the open follow-up. A new date alone
  // reschedules it. A new assignee takes it over.
  if (String(lead.assignedTo || "") !== assigneeBefore) {
    await reassignLeadFollowUp(lead);
    // The Sales Executive it now belongs to is told (P1 step 14).
    if (lead.assignedTo) await notifyLeadAssigned({ _id: lead.assignedTo, role: "Sales_Executive" }, lead, account.name || account.email);
  }
  await syncLeadFollowUp(lead, { actor: account, activity: currentLeadStatus(lead.status) !== statusBefore });

  await auditNetworkWrite({ account, module: 'Leads', action: 'Updated lead', request, targetType: 'Lead', targetId: lead._id, targetLabel: lead.businessName, after: { status: lead.status, assignedTo: lead.assignedTo || null } });
  // A new pincode in another distributor's territory is saved, with a warning.
  const territoryWarningInfo =
    pincode !== undefined ? await checkTerritory({ pincode: lead.pincode, distributorId: lead.distributorId, subject: { type: 'Lead', id: lead._id, label: lead.businessName } }) : null;
  return Response.json({ success: true, lead, ...(territoryWarningInfo ? { territoryWarning: territoryWarningInfo } : {}) }, { status: 200 });
}
