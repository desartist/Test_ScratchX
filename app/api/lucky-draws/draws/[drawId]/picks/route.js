import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { getPickState, pickWinner } from '@/lib/services/luckyDraw/pickService';

/** Physical draw: the pick screen's state (prizes, progress, winners so far). */
export async function GET(_request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { drawId } = await params;
    return ok(await getPickState(merchantId, drawId));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Physical draw: the owner marks the customer on a drawn slip as the winner of the next prize. */
export async function POST(request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { drawId } = await params;
    const { entryCode } = await readJson(request);
    return ok(await pickWinner(merchantId, drawId, entryCode, { accountId: account._id }), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
