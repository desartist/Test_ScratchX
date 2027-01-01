import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { finishPicking } from '@/lib/services/luckyDraw/pickService';

/** Physical draw: finish once every prize has a winner (or nobody is left without one). */
export async function POST(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { drawId } = await params;
    return ok(await finishPicking(merchantId, drawId, { accountId: account._id }));
  } catch (err) {
    return errorResponse(err);
  }
}
