// Super_Admin: every Super Distributor with the same headline numbers as their dashboard.
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import { ok, errorResponse, requireSuperAdmin } from '@/lib/network/http';
import { getNetworkScope } from '@/lib/services/network/scope';
import { computeNetworkMetrics, cachedNetworkMetrics, resolvePeriod } from '@/lib/services/network/metrics';
import { withDistributorScores, superDistributorScorecard } from '@/lib/services/network/scorecard';

export async function GET(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const period = new URL(request.url).searchParams.get('period') || 'this_month';
    resolvePeriod(period); // validates
    const sds = await Account.find({ role: 'Super_Distributor' }).select('name email status profile.companyName').sort({ name: 1 }).lean();
    const regions = await Region.find({ superDistributorId: { $in: sds.map((s) => s._id) } }).select('name code superDistributorId').lean();
    const rows = [];
    for (const sd of sds) {
      const scope = await getNetworkScope(account, { asSuperDistributorId: sd._id });
      // Same cache entry and shape as the Super Distributor's own dashboard.
      const m = await cachedNetworkMetrics(scope, 'dashboard', period, async () => withDistributorScores(scope, await computeNetworkMetrics(scope, { period })));
      const card = await cachedNetworkMetrics(scope, 'score', m.mrr.month, () => superDistributorScorecard(scope, m.mrr.month));
      const region = regions.find((r) => String(r.superDistributorId) === String(sd._id));
      rows.push({
        _id: sd._id,
        name: sd.profile?.companyName || sd.name || sd.email,
        status: sd.status,
        region: region ? `${region.name} (${region.code})` : null,
        mrr: m.mrr,
        distributors: m.distributors,
        payingRetailers: m.payingRetailers,
        activation: m.activation,
        renewal: m.renewal,
        attention: m.attention,
        score: card.score,
      });
    }
    const sum = (f) => rows.reduce((t, r) => t + (f(r) || 0), 0);
    return ok({
      period,
      totals: {
        mrr: sum((r) => r.mrr.value),
        superDistributors: rows.length,
        distributors: sum((r) => r.distributors.total),
        activeDistributors: sum((r) => r.distributors.active),
        payingRetailers: sum((r) => r.payingRetailers.total),
      },
      superDistributors: rows.sort((a, b) => b.mrr.value - a.mrr.value),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
