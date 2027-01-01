import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { deleteCampaign, getCampaignDetail, updateCampaign } from '@/lib/services/luckyDraw/campaignService';

export async function GET(_request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    return ok(await getCampaignDetail(merchantId, id));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Edits a Lucky Draw. Drafts take the same body as POST /campaigns. Published draws whose draw has
 * not run take only name, description, bannerUrl, prizes, requireLocation and customerFields.
 */
export async function PATCH(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    return ok(await updateCampaign(merchantId, id, await readJson(request)));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Permanently deletes a draft, or a published draw nobody has entered whose draw has not run. */
export async function DELETE(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    return ok(await deleteCampaign(merchantId, id, { account }));
  } catch (err) {
    return errorResponse(err);
  }
}
