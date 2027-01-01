import { ok, errorResponse, readJson, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { unsuspendCampaign } from '@/lib/services/luckyDraw/adminService';

/** Lifts a suspension. Body: { reason? }. */
export async function POST(request, { params }) {
  try {
    const { error, account } = await requireLuckyDrawAdmin('edit');
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    return ok(await unsuspendCampaign(id, { reason: body.reason, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
