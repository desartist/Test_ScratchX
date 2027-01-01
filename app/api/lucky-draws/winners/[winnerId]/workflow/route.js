import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { updateWinnerWorkflow } from '@/lib/services/luckyDraw/winnerWorkflowService';

/** The owner records a winner's follow-up status. Body: { status, note }. */
export async function PATCH(request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { winnerId } = await params;
    const body = await readJson(request);
    return ok(await updateWinnerWorkflow(merchantId, winnerId, { status: body.status, note: body.note, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
