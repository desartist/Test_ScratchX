import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { ValidationError } from '@/lib/errors';
import { AUDIT_ACTIONS } from '@/lib/luckyDraw/constants';
import { listAudit } from '@/lib/services/luckyDraw/auditService';

/** The platform-wide Lucky Draw audit log, newest first. ?action=, ?before= (ISO date) for older pages. */
export async function GET(request) {
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const params = new URL(request.url).searchParams;
    const action = params.get('action');
    if (action && !AUDIT_ACTIONS.includes(action)) throw new ValidationError('Unknown action');
    return ok(await listAudit({ action, before: params.get('before'), limit: 100 }));
  } catch (err) {
    return errorResponse(err);
  }
}
