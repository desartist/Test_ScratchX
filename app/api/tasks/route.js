// Tasks (docs/super-distributor.md, P1 step 3).
// GET ?view=mine|team|network&bucket=overdue|today|upcoming|done — the caller's tasks;
//   a Distributor's team view adds its Sales Executives', a Super Distributor's network view
//   their whole network.
// POST { title, notes?, dueAt, assignedTo? } — an activity, assigned down the chain.
import { ok, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { listTasks, createTask } from '@/lib/services/network/taskService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

const TASK_ROLES = ['Distributor', 'Sales_Executive', 'Super_Distributor'];

export async function GET(request) {
  try {
    const { account, error } = await requireRoles(TASK_ROLES, 'Your role has no tasks');
    if (error) return error;
    const p = new URL(request.url).searchParams;
    return ok(await listTasks(account, { view: p.get('view') || 'mine', bucket: p.get('bucket') || 'today', page: p.get('page'), limit: p.get('limit') }));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireRoles(TASK_ROLES, 'Your role has no tasks');
    if (error) return error;
    const body = await readJson(request);
    const task = await createTask(account, body || {});
    await auditNetworkWrite({
      account,
      module: 'Tasks',
      action: 'Assigned a task',
      request,
      targetType: 'Task',
      targetId: task._id,
      targetLabel: task.title,
      after: { assignedTo: task.assignedTo, dueAt: task.dueAt },
    });
    return ok(task.toObject(), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
