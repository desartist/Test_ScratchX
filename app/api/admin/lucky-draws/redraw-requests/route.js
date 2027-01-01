import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { listRedrawRequests } from '@/lib/services/luckyDraw/redrawService';

/** Winner replacement requests from store owners. ?status=pending|approved|declined */
export async function GET(request) {
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const status = new URL(request.url).searchParams.get('status') || null;
    return ok(await listRedrawRequests({ status }));
  } catch (err) {
    return errorResponse(err);
  }
}
