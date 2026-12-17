// Super_Admin: POST { url, status: 'verified' | 'rejected', note } — check one document on a request.
// A rejected document notifies the requester and counts against the network's Compliance score.
import { ok, errorResponse, readJson, requireSuperAdmin } from '@/lib/network/http';
import { reviewRequestDocument } from '@/lib/services/network/complianceService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function POST(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    const updated = await reviewRequestDocument(account, id, body);
    await logAdminAction({ account, module: 'Approvals', action: `Document ${body.status}`, request, targetType: 'ApprovalRequest', targetId: updated._id, targetLabel: updated.requestNumber, after: { url: body.url, status: body.status }, reason: body.note || null });
    return ok(updated);
  } catch (err) {
    return errorResponse(err);
  }
}
