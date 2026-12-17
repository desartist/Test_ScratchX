// POST /api/approvals/[id]/{submit|review|approve|reject|request-changes|cancel|retry}
// review: { decision: 'forward' | 'return', recommendation: 'approve' | 'reject', note }
// approve / reject / request-changes: { note } (required for reject and request-changes)
// reject: { policy: true } marks it rejected as against policy (counts against Compliance)
import { ok, fail, errorResponse, requireRoles } from '@/lib/network/http';
import { transition } from '@/lib/services/approvals/approvalService';

const ROLES = ['Super_Admin', 'Super_Distributor', 'Distributor'];
const ACTIONS = ['submit', 'review', 'approve', 'reject', 'request-changes', 'cancel', 'retry'];

export async function POST(request, { params }) {
  try {
    const { account, error } = await requireRoles(ROLES);
    if (error) return error;
    const { id, action } = await params;
    if (!ACTIONS.includes(action)) return fail('Unknown action', 404);
    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    let serviceAction = action.replace('-', '_');
    if (action === 'review') {
      if (!['forward', 'return'].includes(body.decision)) return fail('decision must be forward or return', 400);
      serviceAction = body.decision;
    }
    return ok(await transition(account, id, serviceAction, { note: body.note, recommendation: body.recommendation, policy: body.policy === true }, { request }));
  } catch (err) {
    return errorResponse(err);
  }
}
