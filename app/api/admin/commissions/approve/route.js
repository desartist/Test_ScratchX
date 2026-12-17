// Super_Admin: approve an earner's pending commission (all, or up to a month). { earnerId, upToPeriod?, reason }
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { approveCommissions } from '@/lib/services/network/payoutService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function POST(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const result = await approveCommissions(account, body.earnerId, { upToPeriod: body.upToPeriod });
    await logAdminAction({
      account,
      module: 'Payments',
      action: `Approved commission${body.upToPeriod ? ` up to ${body.upToPeriod}` : ''}`,
      request,
      targetType: 'Account',
      targetId: result.earner._id,
      targetLabel: result.earner.name,
      after: { lines: result.approved, total: result.total },
      reason,
    });
    return ok(result);
  } catch (err) {
    return errorResponse(err);
  }
}
