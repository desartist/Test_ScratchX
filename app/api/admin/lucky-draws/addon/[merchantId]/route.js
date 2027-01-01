import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { activationHistory } from '@/lib/services/luckyDraw/addonAdminService';

/** One retailer's Lucky Draw entries, line by line, newest first. ?after=<next> for the next page. */
export async function GET(request, { params }) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const { merchantId } = await params;
    return ok(await activationHistory(merchantId, { after: new URL(request.url).searchParams.get('after') }));
  } catch (err) {
    return errorResponse(err);
  }
}
