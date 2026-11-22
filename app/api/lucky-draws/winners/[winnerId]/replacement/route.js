import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { requestReplacement } from '@/lib/services/luckyDraw/redrawService';

/** The owner asks ScratchX to replace a rejected or unreachable winner. Body: { reason }. */
export async function POST(request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { winnerId } = await params;
    const body = await readJson(request);
    return ok(await requestReplacement(merchantId, winnerId, { reason: body.reason, account }), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
