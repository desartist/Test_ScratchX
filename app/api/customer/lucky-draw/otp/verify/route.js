import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { verifiedContactToken } from '@/lib/luckyDraw/tokens';
import { maskPhone } from '@/lib/luckyDraw/rememberedCustomer';
import { requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { loadOpenCampaign } from '@/lib/services/luckyDraw/entryGate';
import { assertNotRegistered, maskEmailAddress, verifyEntryCode } from '@/lib/services/luckyDraw/emailOtpService';

/**
 * Public. Step 2 of a QR entry (mobile + email → CODE → name + consent → ticket): checks the
 * 6-digit code sent to this mobile on WhatsApp (or by email) and uses it up. Answers with a short-lived
 * proof (verifiedToken) that step 3 sends with the name instead of the code. Needs the entry
 * access token from /verify (same browser session).
 *
 * Body: { campaignId, accessToken, customerMobile, customerEmail, code }
 */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const body = await readJson(request);
    const now = new Date();
    const sessionId = entrySessionId(request);
    const access = requireEntryAccess(body.accessToken, sessionId, body.campaignId, now);
    const campaign = await loadOpenCampaign(access.campaignId, now, 'qr');
    await assertNotRegistered(campaign, body.customerMobile);
    await verifyEntryCode({ campaignId: campaign._id, phone: body.customerMobile, email: body.customerEmail, code: body.code, now });
    const email = String(body.customerEmail || '').trim().toLowerCase();
    return ok({
      verifiedToken: verifiedContactToken({ campaignId: campaign._id, phone: body.customerMobile, email, sessionId, now: now.getTime() }),
      maskedMobile: maskPhone(body.customerMobile),
      maskedEmail: email ? maskEmailAddress(email) : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
