import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import { listTickets, createTicket, supportMetrics } from "@/lib/services/network/supportService";
import { auditNetworkWrite } from "@/lib/services/network/networkAudit";
import { networkSettings, istMonth } from "@/lib/services/network/metrics";

// GET/POST /api/support-tickets — tickets for the signed-in Merchant, Distributor, Sales
// Executive or Super Distributor (as opposed to /api/admin/support-tickets, which is
// Super_Admin). Network rules: lib/services/network/supportService.js.
//
// GET ?view=mine|team|network&status=open|closed|all&level=network|scratchx&page=&limit=
//   mine: my tickets (default; status defaults to all, as before);
//   team: a Distributor's and its Sales Executives' tickets;
//   network: a Super Distributor's network tickets, plus this month's support metrics.
const ROLES = ["Merchant", "Distributor", "Sales_Executive", "Super_Distributor"];

function errorJson(err) {
  const status = err?.statusCode || 500;
  if (status >= 500) console.error("[support-tickets]", err);
  return Response.json({ success: false, error: status >= 500 ? "Something went wrong" : err.message }, { status });
}

export async function GET(request) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  if (!ROLES.includes(account.role)) {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const view = searchParams.get("view") || "mine";
    const result = await listTickets(account, {
      view,
      status: searchParams.get("status") || "all",
      level: searchParams.get("level") || undefined,
      page: searchParams.get("page") ?? 1,
      limit: searchParams.get("limit") ?? 20,
    });
    let metrics;
    if (view === "network") {
      const settings = await networkSettings();
      const month = istMonth(new Date());
      metrics = { month: month.key, ...(await supportMetrics(account._id, { start: month.start, end: month.end, slaHours: settings.escalationSlaHours })) };
    }
    return Response.json({ success: true, ...result, ...(metrics ? { metrics } : {}) }, { status: 200 });
  } catch (err) {
    return errorJson(err);
  }
}

export async function POST(request) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  if (!ROLES.includes(account.role)) {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await request.json();
    if (!body?.subject || !body?.description) {
      return Response.json({ success: false, error: "subject and description are required" }, { status: 400 });
    }
    const ticket = await createTicket(account, body);
    if (account.role !== "Merchant") {
      await auditNetworkWrite({ account, module: "Support", action: "Raised a support ticket", request, targetType: "SupportTicket", targetId: ticket._id, targetLabel: ticket.subject, after: { level: ticket.level, priority: ticket.priority } });
    }
    return Response.json({ success: true, ticket }, { status: 201 });
  } catch (err) {
    return errorJson(err);
  }
}
