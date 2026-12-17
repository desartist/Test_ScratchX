// PATCH { action: 'check_in' (note, progress?) | 'close' (status, note, goals?) | 'update' (reason?, endDate?) }.
import { ok, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { updatePlan } from '@/lib/services/network/performanceService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

const LABEL = { check_in: 'Recorded an improvement plan check-in', close: 'Closed an improvement plan', update: 'Edited an improvement plan' };

export async function PATCH(request, { params }) {
  try {
    const { account, scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    const plan = await updatePlan(account, scope, id, body.action, body);
    await auditNetworkWrite({
      account,
      module: 'Network',
      action: LABEL[body.action] || 'Changed an improvement plan',
      request,
      targetType: 'ImprovementPlan',
      targetId: plan._id,
      targetLabel: plan.title,
      after: { status: plan.status, checkIns: plan.checkIns.length },
    });
    return ok(plan);
  } catch (err) {
    return errorResponse(err);
  }
}
