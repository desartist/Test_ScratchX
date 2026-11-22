import { ok, errorResponse, readJson, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { ValidationError } from '@/lib/errors';
import { decideRedrawRequest } from '@/lib/services/luckyDraw/redrawService';

/**
 * Super Admin decides a replacement request. Body: { decision: 'approve' | 'decline', note }.
 * Approving draws a replacement winner at once.
 */
export async function POST(request, { params }) {
  try {
    const { error, account } = await requireLuckyDrawAdmin('redraw');
    if (error) return error;
    const { requestId } = await params;
    const body = await readJson(request);
    if (!['approve', 'decline'].includes(body.decision)) throw new ValidationError('Choose approve or decline');
    return ok(await decideRedrawRequest(requestId, { approve: body.decision === 'approve', note: body.note, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
