import { ValidationError } from '@/lib/errors';
import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { setCampaignStatus } from '@/lib/services/luckyDraw/campaignService';

const ALLOWED = ['active', 'paused'];

/**
 * Body: { status: 'active' | 'paused', pauseCurrent? }. Only one Lucky Draw can be active: with another
 * one active this answers 409 ANOTHER_DRAW_ACTIVE and details.activeDraw { id, name }, unless
 * pauseCurrent is true, which pauses that one and starts this one.
 */
export async function PATCH(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    const { status, pauseCurrent } = await readJson(request);
    if (!ALLOWED.includes(status)) throw new ValidationError('Status must be "active" or "paused"');
    return ok(await setCampaignStatus(merchantId, id, status, new Date(), { pauseCurrent: pauseCurrent === true }));
  } catch (err) {
    return errorResponse(err);
  }
}
