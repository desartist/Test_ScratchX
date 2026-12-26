import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { lookupSlip } from '@/lib/services/luckyDraw/pickService';

/** Physical draw: who is on this slip, and can they win? ?code=SX-2K26-482125 or the last 6 digits. */
export async function GET(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { drawId } = await params;
    const code = new URL(request.url).searchParams.get('code') || '';
    return ok(await lookupSlip(merchantId, drawId, code));
  } catch (err) {
    return errorResponse(err);
  }
}
