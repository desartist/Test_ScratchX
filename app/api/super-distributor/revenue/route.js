// Regional revenue: totals, new / renewal / add-on split, by distributor, by Sales Executive,
// top retailers, MRR, 6 months and a 30-day forecast. ?period=this_month|last_month|quarter
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { computeNetworkRevenue, cachedNetworkMetrics } from '@/lib/services/network/metrics';
import { revenueForecast } from '@/lib/services/network/forecastService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const period = new URL(request.url).searchParams.get('period') || 'this_month';
    const [revenue, forecast] = await Promise.all([
      cachedNetworkMetrics(scope, 'revenue', period, () => computeNetworkRevenue(scope, { period })),
      cachedNetworkMetrics(scope, 'forecast', 'next30', () => revenueForecast(scope)),
    ]);
    // P1 step 14: by Sales Executive (in revenue), the 30-day forecast, and whether this network
    // may see outstanding payments (GET /api/super-distributor/outstanding-payments).
    return ok({ ...revenue, forecast, outstandingPaymentsVisible: !!scope.outstandingPaymentsVisible });
  } catch (err) {
    return errorResponse(err);
  }
}
