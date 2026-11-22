import { ok, errorResponse, readJson, requireEntryStaff } from '@/lib/luckyDraw/http';
import { issueStoreOtp } from '@/lib/services/luckyDraw/verificationService';

/**
 * A staff member generates a 6-digit code for one customer standing at the printed QR.
 * Valid 60 seconds, once, for this campaign and store only. Store managers and staff always
 * get a code for their own store; the merchant and managers send { storeId } (optional when
 * the draw has one store).
 */
export async function POST(request, { params }) {
  try {
    const { error, account } = await requireEntryStaff();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const result = await issueStoreOtp({ account, campaignId: id, storeId: body.storeId || null });
    return ok(result, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
