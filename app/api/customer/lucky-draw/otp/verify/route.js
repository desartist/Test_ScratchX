import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { verifiedContactToken } from '@/lib/luckyDraw/tokens';
import { maskPhone } from '@/lib/luckyDraw/rememberedCustomer';
import { requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { assertEntriesLeft } from '@/lib/services/luckyDraw/entryCredits';
import { loadOpenCampaign } from '@/lib/services/luckyDraw/entryGate';
import { assertNotRegistered, verifyEntryCode } from '@/lib/services/luckyDraw/emailOtpService';

/**
 * Public. Step 2 of a QR entry (mobile → CODE → name, email, consent → ticket): checks the
 * 6-digit code sent to this mobile on WhatsApp and uses it up. Answers with a short-lived
 * proof (verifiedToken) that step 3 sends with the name instead of the code. Needs the entry
 * access token from /verify (same browser session).
 *
 * Body: { campaignId, accessToken, customerMobile, code }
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
    await assertEntriesLeft(campaign.merchantId, now);
    await verifyEntryCode({ campaignId: campaign._id, phone: body.customerMobile, code: body.code, now });
    return ok({
      verifiedToken: verifiedContactToken({ campaignId: campaign._id, phone: body.customerMobile, sessionId, now: now.getTime() }),
      maskedMobile: maskPhone(body.customerMobile),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
