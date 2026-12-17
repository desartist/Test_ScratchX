// A distributor's performance reviews and improvement plans (P1 step 9).
// GET — the Super Distributor (or Super_Admin read-only with ?superDistributorId=).
// POST { kind: 'review', period?, strengths?, concerns?, outcome? } — a draft review (scorecard copied in);
//      { kind: 'plan', title, reason?, goals: [{ metric, label?, target?, dueDate? }], endDate, startDate?, checkInEveryDays?, reviewId? }.
import { ok, fail, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { performanceFor, createReview, createPlan } from '@/lib/services/network/performanceService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

export async function GET(request, { params }) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const { id } = await params;
    return ok(await performanceFor(scope, id));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request, { params }) {
  try {
    const { account, scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    if (body.kind !== 'review' && body.kind !== 'plan') return fail('Choose a review or a plan.', 400);
    const doc = body.kind === 'review' ? await createReview(account, scope, id, body) : await createPlan(account, scope, id, body);
    await auditNetworkWrite({
      account,
      module: 'Network',
      action: body.kind === 'review' ? `Started a ${doc.period} performance review` : 'Set an improvement plan',
      request,
      targetType: body.kind === 'review' ? 'PerformanceReview' : 'ImprovementPlan',
      targetId: doc._id,
      targetLabel: body.kind === 'review' ? doc.period : doc.title,
      after: body.kind === 'review' ? { distributorId: id, period: doc.period } : { distributorId: id, goals: doc.goals.length, endDate: doc.endDate },
    });
    return ok(doc, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
