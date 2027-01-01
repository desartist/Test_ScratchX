import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { sendPickNow } from '@/lib/services/luckyDraw/pickService';

/** Physical draw: skip the rest of the undo window and message this winner now. */
export async function POST(_request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { drawId, winnerId } = await params;
    return ok(await sendPickNow(merchantId, drawId, winnerId));
  } catch (err) {
    return errorResponse(err);
  }
}
