// PATCH { action: 'complete', outcome? } — the assignee closes their task.
//       { action: 'cancel' } — whoever assigned it withdraws it.
//       { action: 'delegate', salesExecutiveId } — a Distributor hands a task to one of its Sales Executives.
import { ok, fail, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { completeTask, cancelTask, delegateTask } from '@/lib/services/network/taskService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

const ACTIONS = {
  complete: { run: (a, id, b) => completeTask(a, id, { outcome: b.outcome }), label: 'Completed a task' },
  cancel: { run: (a, id) => cancelTask(a, id), label: 'Cancelled a task' },
  delegate: { run: (a, id, b) => delegateTask(a, id, b.salesExecutiveId), label: 'Handed a task to a Sales Executive' },
};

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireRoles(['Distributor', 'Sales_Executive', 'Super_Distributor'], 'Your role has no tasks');
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    const action = ACTIONS[body.action];
    if (!action) return fail('Choose complete, cancel or delegate.', 400);
    const task = await action.run(account, id, body);
    await auditNetworkWrite({
      account,
      module: 'Tasks',
      action: action.label,
      request,
      targetType: 'Task',
      targetId: task._id,
      targetLabel: task.title,
      after: { status: task.status, assignedTo: task.assignedTo, onTime: task.onTime },
    });
    return ok(task.toObject());
  } catch (err) {
    return errorResponse(err);
  }
}
