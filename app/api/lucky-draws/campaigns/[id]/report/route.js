import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { getCampaignReport } from '@/lib/services/luckyDraw/campaignService';

/** The Reports tab: entries by status, store, day and verification, and winners by follow-up status. */
export async function GET(_request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    return ok(await getCampaignReport(merchantId, id));
  } catch (err) {
    return errorResponse(err);
  }
}
