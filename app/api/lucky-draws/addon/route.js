import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { addonStatus } from '@/lib/services/luckyDraw/addonService';

/** Where the signed-in business stands with the Lucky Draw add-on: state, dates, entries left, masked number. */
export async function GET() {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    return ok(await addonStatus(merchantId));
  } catch (err) {
    return errorResponse(err);
  }
}
