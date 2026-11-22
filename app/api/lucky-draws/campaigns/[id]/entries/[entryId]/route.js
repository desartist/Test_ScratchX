import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { setEntryStatus } from '@/lib/services/luckyDraw/entryListService';

/** Disqualifies an entry or makes it eligible again, before the draw. Body: { status, reason }. */
export async function PATCH(request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { id, entryId } = await params;
    const body = await readJson(request);
    return ok(await setEntryStatus(merchantId, id, entryId, { status: body.status, reason: body.reason, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
