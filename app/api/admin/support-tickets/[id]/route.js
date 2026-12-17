import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import SupportTicket from "@/models/supportTicketModel";
import { decidePriorityRequest, recordAdminAction, notifyAdminUpdate } from "@/lib/services/network/supportService";

function superAdminOnly(account) {
  if (account.role !== "Super_Admin") {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  return null;
}

// GET /api/admin/support-tickets/[id] — full ticket detail with replies
export async function GET(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const denied = superAdminOnly(account);
  if (denied) return denied;

  const { id } = await params;
  const ticket = await SupportTicket.findById(id)
    .populate("requesterId", "name email profile.storeName profile.companyName phone")
    .populate("assignedTo", "name email")
    .populate("replies.authorId", "name");

  if (!ticket) {
    return Response.json({ success: false, error: "Ticket not found" }, { status: 404 });
  }

  return Response.json({ success: true, ticket }, { status: 200 });
}

// PATCH /api/admin/support-tickets/[id] — assign / change status / reply /
// escalate (escalate = bump priority to Critical) / priority_decision (accept or decline a
// Super Distributor's priority request: { accept: true|false }). One action per call.
// Every action goes in the ticket's history; a reply or resolution tells the requester
// (and, for an escalated network ticket, its Super Distributor).
export async function PATCH(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const denied = superAdminOnly(account);
  if (denied) return denied;

  const { id } = await params;
  const body = await request.json();
  const ticket = await SupportTicket.findById(id);
  if (!ticket) {
    return Response.json({ success: false, error: "Ticket not found" }, { status: 404 });
  }

  let notifyWhat = null;
  if (body.action === "priority_decision") {
    try {
      await decidePriorityRequest(account, ticket, body.accept === true);
    } catch (err) {
      return Response.json({ success: false, error: err.message }, { status: err.statusCode || 500 });
    }
  } else if (body.action === "assign") {
    ticket.assignedTo = body.assignedTo || null;
  } else if (body.action === "status") {
    const VALID = ["Open", "In Progress", "Waiting", "Resolved", "Closed"];
    if (!VALID.includes(body.status)) {
      return Response.json({ success: false, error: "Invalid status" }, { status: 400 });
    }
    ticket.status = body.status;
    if (body.status === "Resolved") {
      ticket.resolvedAt = new Date();
      notifyWhat = "resolved";
    }
    if (body.status === "Closed") ticket.closedAt = new Date();
    if (body.status === "Open" || body.status === "In Progress") {
      ticket.resolvedAt = null;
      ticket.closedAt = null;
    }
  } else if (body.action === "escalate") {
    ticket.priority = "Critical";
  } else if (body.action === "reply") {
    if (!body.message?.trim()) {
      return Response.json({ success: false, error: "message is required" }, { status: 400 });
    }
    ticket.replies.push({
      authorId: account._id,
      authorName: account.name || account.email,
      message: body.message,
      isInternalNote: !!body.isInternalNote,
      authorRole: account.role,
    });
    if (!body.isInternalNote) notifyWhat = "replied";
    if (ticket.status === "Open") ticket.status = "In Progress";
  } else {
    return Response.json(
      { success: false, error: "action must be one of: assign, status, escalate, reply, priority_decision" },
      { status: 400 },
    );
  }

  if (body.action !== "priority_decision") {
    recordAdminAction(ticket, account, body.action, body.action === "status" ? body.status : body.action === "reply" && body.isInternalNote ? "Internal note" : null);
    await ticket.save();
  }
  if (notifyWhat) await notifyAdminUpdate(ticket, notifyWhat);
  await ticket.populate([
    { path: "requesterId", select: "name email profile.storeName profile.companyName" },
    { path: "assignedTo", select: "name email" },
    { path: "replies.authorId", select: "name" },
  ]);

  return Response.json({ success: true, ticket }, { status: 200 });
}
