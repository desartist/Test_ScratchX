import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { getAdminCampaign } from '@/lib/services/luckyDraw/adminService';

export async function GET(_request, { params }) {
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const { id } = await params;
    return ok(await getAdminCampaign(id));
  } catch (err) {
    return errorResponse(err);
  }
}
