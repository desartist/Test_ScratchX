// POST { kind: 'review' | 'plan', id, comment? } — the distributor acknowledges it (once).
import { ok, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { acknowledge } from '@/lib/services/network/performanceService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

export async function POST(request) {
  try {
    const { account, error } = await requireRoles(['Distributor'], 'Only distributors acknowledge their reviews');
    if (error) return error;
    const body = (await readJson(request)) || {};
    const doc = await acknowledge(account, body.kind, body.id, { comment: body.comment });
    await auditNetworkWrite({
      account,
      module: 'Network',
      action: body.kind === 'review' ? `Acknowledged the ${doc.period} performance review` : 'Acknowledged an improvement plan',
      request,
      targetType: body.kind === 'review' ? 'PerformanceReview' : 'ImprovementPlan',
      targetId: doc._id,
      targetLabel: doc.period || doc.title,
      after: { comment: doc.distributorComment },
    });
    return ok(doc);
  } catch (err) {
    return errorResponse(err);
  }
}
