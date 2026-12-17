// PATCH { action: 'update' (strengths, concerns, outcome, refreshScorecard) | 'share' } — a draft review.
import { ok, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { updateReview } from '@/lib/services/network/performanceService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

export async function PATCH(request, { params }) {
  try {
    const { account, scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    const review = await updateReview(account, scope, id, body.action, body);
    await auditNetworkWrite({
      account,
      module: 'Network',
      action: body.action === 'share' ? `Shared the ${review.period} performance review` : `Edited the ${review.period} performance review`,
      request,
      targetType: 'PerformanceReview',
      targetId: review._id,
      targetLabel: review.period,
      after: { status: review.status, outcome: review.outcome },
    });
    return ok(review);
  } catch (err) {
    return errorResponse(err);
  }
}
