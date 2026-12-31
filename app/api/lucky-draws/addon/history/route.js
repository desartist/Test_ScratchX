import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { entryHistory } from '@/lib/services/luckyDraw/addonService';

/** Every change to the signed-in business's Lucky Draw entries, newest first. ?after=<next> for the next page. */
export async function GET(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    return ok(await entryHistory(merchantId, { after: new URL(request.url).searchParams.get('after') }));
  } catch (err) {
    return errorResponse(err);
  }
}
