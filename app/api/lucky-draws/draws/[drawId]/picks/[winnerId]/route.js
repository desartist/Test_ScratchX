import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { undoPick } from '@/lib/services/luckyDraw/pickService';

/** Physical draw: undo a pick within its undo window (the winner has not been messaged yet). */
export async function DELETE(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { drawId, winnerId } = await params;
    return ok(await undoPick(merchantId, drawId, winnerId, { accountId: account._id }));
  } catch (err) {
    return errorResponse(err);
  }
}
