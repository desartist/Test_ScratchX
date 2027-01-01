import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { cancelCampaign } from '@/lib/services/luckyDraw/campaignService';

/** Cancels a Lucky Draw before its draw runs. Body: { reason? }. */
export async function POST(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    return ok(await cancelCampaign(merchantId, id, { reason: body.reason }));
  } catch (err) {
    return errorResponse(err);
  }
}
