import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { fail, ok, errorResponse, readJson, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { addonOverview, saveOffer } from '@/lib/services/luckyDraw/addonAdminService';

/** The Lucky Draw add-on: the offer, the numbers and who activated it. ?q= (retailer), ?page= */
export async function GET(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await addonOverview({ q: params.get('q') || '', page: params.get('page') }));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Changes the offer. Super Admin only. Body: { version, firstDay, lastDay, freeEntries, freeDays, termsVersion } */
export async function POST(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, account } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    if (account.role !== 'Super_Admin') return fail('Only a Super Admin can change the offer', 403);
    return ok(await saveOffer({ account, input: await readJson(request) }), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
