// Super_Admin: PATCH { action: 'resolve', reason } — resolve a flag (the reason is the resolution note).
import { ok, fail, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { resolveFlag } from '@/lib/services/network/complianceService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    if (body.action !== 'resolve') return fail('Only resolve is supported.', 400);
    const reason = requireReason(body);
    const flag = await resolveFlag(account, id, reason);
    await logAdminAction({ account, module: 'Network', action: 'Resolved a compliance flag', request, targetType: 'Account', targetId: flag.accountId, targetLabel: flag.title, before: { status: 'open' }, after: { status: 'resolved' }, reason });
    return ok(flag);
  } catch (err) {
    return errorResponse(err);
  }
}
