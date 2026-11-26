import { brandedQrImage } from '@/lib/luckyDraw/brandedQr';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { getOwnedCampaign } from '@/lib/services/luckyDraw/campaignService';
import { printedQrUrl } from '@/lib/services/luckyDraw/verificationService';

/**
 * The permanent printed QR for one store (?store=<storeId>; optional when the draw has one store).
 * Its link carries a signed { campaign, store } token, so it cannot be edited to point at another
 * store. On its own it does not let anyone in: the customer also types a 6-digit code that staff
 * generate at the counter (POST .../store-otp). Every QR is per store; there is no whole-draw QR.
 */
export async function GET(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    const campaign = await getOwnedCampaign(merchantId, id);

    const requestUrl = new URL(request.url);
    const storeParam = requestUrl.searchParams.get('store');
    const active = campaign.assignedStores.filter((s) => s.status === 'active');
    let store;
    if (storeParam) {
      store = active.find((s) => String(s.storeId) === storeParam);
      if (!store) throw new NotFoundError('Store not found in this draw');
    } else if (active.length === 1) {
      store = active[0];
    } else {
      throw new ValidationError('Choose the store this QR code is for');
    }

    const url = printedQrUrl(requestUrl.origin, campaign._id, store.storeId);
    // ScratchX-branded (navy, orange eyes, logo in the middle), as a PNG for printing.
    const { dataUrl, format } = await brandedQrImage(url, { size: 1024 });
    return ok({ url, dataUrl, format, storeId: String(store.storeId), storeName: store.storeName, mode: 'staff_otp' });
  } catch (err) {
    return errorResponse(err);
  }
}
