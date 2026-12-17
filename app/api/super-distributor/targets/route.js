// GET ?month=YYYY-MM: own targets (set by ScratchX) and each distributor's targets with limits.
// PUT { month, metric, targets: [{ distributorId, value | null }] }: set distributors' targets
// within limits (Super Distributor only; Super_Admin's read-only view can't).
import { ok, fail, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { targetsView, setDistributorTargets } from '@/lib/services/network/targetService';
import { monthKeyOf, invalidateNetworkMetrics } from '@/lib/services/network/metrics';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const month = new URL(request.url).searchParams.get('month') || monthKeyOf();
    return ok(await targetsView(scope, month));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(request) {
  try {
    const { account, error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    if (scope.readOnly) return fail('This view is read-only.', 403);
    const body = await readJson(request);
    const change = await setDistributorTargets(account, scope, body.month, body.metric, body.targets);
    invalidateNetworkMetrics(scope.superDistributorId);
    await logAdminAction({
      account,
      module: 'Targets',
      action: `Set distributor ${body.metric} targets for ${body.month}`,
      request,
      targetType: 'Network',
      targetId: scope.superDistributorId,
      targetLabel: `${body.metric} · ${body.month}`,
      before: change.before,
      after: change.after,
    });
    return ok(await targetsView(scope, body.month));
  } catch (err) {
    return errorResponse(err);
  }
}
