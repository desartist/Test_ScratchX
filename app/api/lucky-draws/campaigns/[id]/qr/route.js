import qrcode from 'qrcode';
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
    const dataUrl = await qrcode.toDataURL(url, { width: 512, margin: 2 });
    return ok({ url, dataUrl, storeId: String(store.storeId), storeName: store.storeName, mode: 'staff_otp' });
  } catch (err) {
    return errorResponse(err);
  }
}
