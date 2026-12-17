// The Super Distributor's scorecard for a month (?month=YYYY-MM, default this month),
// with each component, its 6-month trend and each distributor's score.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { superDistributorScorecard, scorecardTrend } from '@/lib/services/network/scorecard';
import { cachedNetworkMetrics, monthKeyOf } from '@/lib/services/network/metrics';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const month = new URL(request.url).searchParams.get('month') || monthKeyOf();
    const data = await cachedNetworkMetrics(scope, 'scorecard', month, async () => ({
      ...(await superDistributorScorecard(scope, month)),
      trend: await scorecardTrend(scope, month),
    }));
    return ok(data);
  } catch (err) {
    return errorResponse(err);
  }
}
