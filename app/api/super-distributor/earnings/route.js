// GET ?month=YYYY-MM — the Super Distributor's override earnings: summary, the month's lines,
// months with lines, and (if ScratchX allows it) their distributors' earnings that month.
// Super_Admin may view a network read-only with ?superDistributorId=.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { earningsSummary, earningLines, earningMonths, subordinateEarnings } from '@/lib/services/network/earningsService';
import { networkSettings, istMonthFromKey } from '@/lib/services/network/metrics';
import { periodOf } from '@/lib/services/network/commissionLedger';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const month = new URL(request.url).searchParams.get('month') || periodOf(new Date());
    istMonthFromKey(month);
    const sdId = scope.superDistributorId;
    const [summary, lines, months, settings] = await Promise.all([earningsSummary(sdId), earningLines(sdId, month), earningMonths(sdId), networkSettings()]);
    const showSubordinates = !!settings.sdCanSeeSubordinateEarnings;
    return ok({ month, summary, lines, months, subordinates: showSubordinates ? await subordinateEarnings(scope, month) : null });
  } catch (err) {
    return errorResponse(err);
  }
}
