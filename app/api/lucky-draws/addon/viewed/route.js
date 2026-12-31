import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { noteAddonEvent } from '@/lib/services/luckyDraw/addonService';

/** The signed-in business opened the offer page. Only the first time is kept, for the admin's numbers. */
export async function POST() {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    await noteAddonEvent(merchantId, 'offer_viewed');
    return ok(null);
  } catch (err) {
    return errorResponse(err);
  }
}
