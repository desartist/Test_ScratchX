// Super_Admin: a Super Distributor's monthly targets.
// GET ?superDistributorId=&month=   PUT { superDistributorId, month, values: { metric: number | null }, reason }
import { ok, fail, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { setSuperDistributorTargets, targetsFor } from '@/lib/services/network/targetService';
import { monthKeyOf, invalidateNetworkMetrics, istMonthFromKey } from '@/lib/services/network/metrics';
import { TARGET_METRICS, metricsFor } from '@/lib/network/scorecardConfig';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const p = new URL(request.url).searchParams;
    const sdId = p.get('superDistributorId');
    if (!sdId) return fail('superDistributorId is required', 400);
    const month = p.get('month') || monthKeyOf();
    istMonthFromKey(month);
    const targets = (await targetsFor([sdId], month)).get(String(sdId)) || {};
    return ok({ month, targets, metrics: metricsFor('Super_Distributor').map((m) => ({ key: m, ...TARGET_METRICS[m] })) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const change = await setSuperDistributorTargets(account, body.superDistributorId, body.month, body.values);
    invalidateNetworkMetrics(body.superDistributorId);
    await logAdminAction({
      account,
      module: 'Targets',
      action: `Set Super Distributor targets for ${body.month}`,
      request,
      targetType: 'Account',
      targetId: body.superDistributorId,
      targetLabel: body.month,
      before: change.before,
      after: change.after,
      reason,
    });
    return ok({ month: body.month, targets: change.after });
  } catch (err) {
    return errorResponse(err);
  }
}
