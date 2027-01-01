import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { resetWinnerPhoneLock } from '@/lib/services/luckyDraw/winnerFollowUpService';

/** The store owner frees a winner's prize link from the phone it is locked to (physical draws). */
export async function POST(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { winnerId } = await params;
    const winner = await resetWinnerPhoneLock(merchantId, winnerId, { account });
    return ok({ _id: winner._id, phoneLocked: !!winner.claimDeviceHash });
  } catch (err) {
    return errorResponse(err);
  }
}
