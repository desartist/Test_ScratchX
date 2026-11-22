import qrcode from 'qrcode';
import { errorResponse, requireEntryStaff } from '@/lib/luckyDraw/http';
import { liveQr } from '@/lib/services/luckyDraw/verificationService';

/**
 * The live QR for a store's screen: a new signed token every 30 seconds. The display page
 * fetches again at `refreshAt`. Store managers and staff always get their own store's code;
 * the merchant and managers pass ?store=<storeId> (optional when the draw has one store).
 */
export async function GET(request, { params }) {
  try {
    const { error, account } = await requireEntryStaff();
    if (error) return error;
    const { id } = await params;
    const requestUrl = new URL(request.url);
    const result = await liveQr({
      account,
      campaignId: id,
      storeId: requestUrl.searchParams.get('store'),
      origin: requestUrl.origin,
    });
    const dataUrl = await qrcode.toDataURL(result.url, { width: 512, margin: 2 });
    return Response.json(
      { success: true, data: { ...result, dataUrl }, error: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
