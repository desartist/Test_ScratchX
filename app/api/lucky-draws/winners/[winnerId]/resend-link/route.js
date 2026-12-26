import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { resendWinnerLink } from '@/lib/services/luckyDraw/winnerFollowUpService';

/** The store owner sends a winner's prize link again (physical draws). */
export async function POST(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { winnerId } = await params;
    const winner = await resendWinnerLink(merchantId, winnerId, { account });
    return ok({ _id: winner._id, status: winner.status, linkSent: !!winner.claimLinkHash });
  } catch (err) {
    return errorResponse(err);
  }
}
