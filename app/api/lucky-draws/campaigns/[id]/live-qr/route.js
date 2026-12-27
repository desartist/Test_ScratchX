import { brandedQrSvg, svgDataUrl } from '@/lib/luckyDraw/brandedQr';
import { errorResponse, requireEntryStaff } from '@/lib/luckyDraw/http';
import { liveQr } from '@/lib/services/luckyDraw/verificationService';

/**
 * The live QR for a store's screen. It changes when a customer scans it, so the display page asks
 * every `pollMs` with ?have=<qrCodeId>, the code it shows: { changed: false } means keep it. Store
 * managers and staff always get their own store's code; the merchant and managers pass ?store=<storeId> (optional when the draw has one store).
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
      have: requestUrl.searchParams.get('have'),
      origin: requestUrl.origin,
    });
    if (!result.changed) {
      return Response.json({ success: true, data: result, error: null }, { headers: { 'Cache-Control': 'no-store' } });
    }
    // Shown on a screen only (never downloaded), so SVG: sharp at any size.
    const dataUrl = svgDataUrl(brandedQrSvg(result.url, { size: 640 }));
    return Response.json(
      { success: true, data: { ...result, dataUrl }, error: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
