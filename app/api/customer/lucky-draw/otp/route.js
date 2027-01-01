import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { clientIp } from '@/lib/rateLimit';
import { requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { sendEntryCode } from '@/lib/services/luckyDraw/emailOtpService';

/**
 * Public. Step 2 of a QR entry: sends the 6-digit verification code to the customer on WhatsApp
 * (never by email, which is asked in step 3). Needs the entry access token from /verify (same browser session). The code is never in the response.
 * Answers 409 ALREADY_REGISTERED, without sending anything, when the number is already entered.
 *
 * Body: { campaignId, accessToken, customerMobile }
 */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const body = await readJson(request);
    const access = requireEntryAccess(body.accessToken, entrySessionId(request), body.campaignId);
    const result = await sendEntryCode({
      campaignId: access.campaignId,
      phone: body.customerMobile,
      qrCodeId: access.qrCodeId,
      ip: clientIp(request),
    });
    return ok(result);
  } catch (err) {
    return errorResponse(err);
  }
}
