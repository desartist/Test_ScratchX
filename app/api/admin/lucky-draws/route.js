import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { listAllCampaigns } from '@/lib/services/luckyDraw/adminService';

/** Every Lucky Draw on the platform with platform totals. ?q= (draw or retailer), ?status=, ?page= */
export async function GET(request) {
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listAllCampaigns({ q: params.get('q') || '', status: params.get('status') || '', page: params.get('page') || 1 }));
  } catch (err) {
    return errorResponse(err);
  }
}
