// The Regional Overview numbers. ?period=this_month|last_month|quarter
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { computeNetworkMetrics, cachedNetworkMetrics } from '@/lib/services/network/metrics';
import { withDistributorScores } from '@/lib/services/network/scorecard';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const period = new URL(request.url).searchParams.get('period') || 'this_month';
    return ok(
      await cachedNetworkMetrics(scope, 'dashboard', period, async () => withDistributorScores(scope, await computeNetworkMetrics(scope, { period })))
    );
  } catch (err) {
    return errorResponse(err);
  }
}
