import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { attachEntrySession, ensureEntrySession } from '@/lib/luckyDraw/entrySession';
import { clientIp } from '@/lib/rateLimit';
import { verifyQrAccess } from '@/lib/services/luckyDraw/verificationService';

/**
 * Public. Step 1 of a QR entry: the scanned live QR is checked against the campaign and store and
 * claimed for this customer. Answers an entry access token for this browser session; the session
 * cookie is set here.
 *
 * Body: { campaignId, token }
 */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const body = await readJson(request);
    const { sessionId, isNew } = ensureEntrySession(request);
    const result = await verifyQrAccess({
      campaignId: body.campaignId,
      token: body.token,
      ip: clientIp(request),
      sessionId,
    });
    const response = ok(result);
    return isNew ? attachEntrySession(response, sessionId) : response;
  } catch (err) {
    return errorResponse(err);
  }
}
