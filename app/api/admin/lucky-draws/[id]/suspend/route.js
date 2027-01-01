import { ok, errorResponse, readJson, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { suspendCampaign } from '@/lib/services/luckyDraw/adminService';

/** Suspends a Lucky Draw (entries and draws stop). Body: { reason }. */
export async function POST(request, { params }) {
  try {
    const { error, account } = await requireLuckyDrawAdmin('edit');
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    return ok(await suspendCampaign(id, { reason: body.reason, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
