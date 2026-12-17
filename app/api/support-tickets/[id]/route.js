// GET /api/support-tickets/[id] — the thread, for whoever may see it (internal notes only
// for the network's Super Distributor).
// PATCH { action: reply | resolve | escalate | request_priority | reopen, ... } — see
// lib/services/network/supportService.js. Audited.
import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import { getTicket, actOnTicket } from "@/lib/services/network/supportService";
import { auditNetworkWrite } from "@/lib/services/network/networkAudit";

const ROLES = ["Merchant", "Distributor", "Sales_Executive", "Super_Distributor"];

function errorJson(err) {
  const status = err?.statusCode || 500;
  if (status >= 500) console.error("[support-tickets/id]", err);
  return Response.json({ success: false, error: status >= 500 ? "Something went wrong" : err.message }, { status });
}

async function signedIn() {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return { error };
  if (!ROLES.includes(account.role)) return { error: Response.json({ success: false, error: "Forbidden" }, { status: 403 }) };
  return { account };
}

export async function GET(request, { params }) {
  const { account, error } = await signedIn();
  if (error) return error;
  try {
    const { id } = await params;
    return Response.json({ success: true, ticket: await getTicket(account, id) }, { status: 200 });
  } catch (err) {
    return errorJson(err);
  }
}

export async function PATCH(request, { params }) {
  const { account, error } = await signedIn();
  if (error) return error;
  try {
    const { id } = await params;
    const body = await request.json();
    const { ticket, summary } = await actOnTicket(account, id, body?.action, body || {});
    await auditNetworkWrite({
      account,
      module: "Support",
      action: summary,
      request,
      targetType: "SupportTicket",
      targetId: ticket._id,
      targetLabel: ticket.subject,
      after: { status: ticket.status, level: ticket.level, priority: ticket.priority, escalationType: ticket.escalationType || null },
    });
    return Response.json({ success: true, ticket }, { status: 200 });
  } catch (err) {
    return errorJson(err);
  }
}
