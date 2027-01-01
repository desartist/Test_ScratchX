import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { dashboardDraw } from '@/lib/services/luckyDraw/dashboardCardService';

/** The retailer's active Lucky Draw, for the QR card on their dashboard. */
export async function GET() {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    return ok(await dashboardDraw(merchantId));
  } catch (err) {
    return errorResponse(err);
  }
}
