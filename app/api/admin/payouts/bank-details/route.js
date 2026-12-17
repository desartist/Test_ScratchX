// Super_Admin: earners' payout details. GET ?verified=true|false · POST { accountId, verified, reason }.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { bankDetailsQueue, setBankVerified } from '@/lib/services/network/payoutService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    return ok({ accounts: await bankDetailsQueue({ verified: new URL(request.url).searchParams.get('verified') || undefined }) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const result = await setBankVerified(account, body.accountId, body.verified === true);
    await logAdminAction({
      account,
      module: 'Payments',
      action: result.verified ? 'Verified payout bank details' : 'Marked payout bank details unverified',
      request,
      targetType: 'Account',
      targetId: result._id,
      targetLabel: result.name,
      after: { verified: result.verified },
      reason,
    });
    return ok(result);
  } catch (err) {
    return errorResponse(err);
  }
}
