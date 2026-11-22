import { connectDB } from '@/lib/connectDB';
import { LUCKY_DRAW_MOBILE_OTP_REQUIRED } from '@/lib/featureFlags';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { DATE_CHANGE_NOTICE, RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { clientIp, enforce } from '@/lib/rateLimit';
import { hashSecret } from '@/lib/luckyDraw/tokens';
import { loadOpenCampaign } from '@/lib/services/luckyDraw/entryGate';
import { consumeEntryAccess, requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { assertNotRegistered, verifyMobileOtp } from '@/lib/services/luckyDraw/mobileOtpService';
import { createEntry, confirmEntry, validateEntryInput } from '@/lib/services/luckyDraw/entryService';

/**
 * Public. Final step of a QR entry. Order matters, so a customer never loses a code to a typo:
 *   1. the entry access token from /verify (same browser session, same campaign);
 *   2. form checks (name, mobile, email, consent) and the per-IP limit;
 *   3. already registered? (no code is used up);
 *   4. the SMS code (LUCKY_DRAW_MOBILE_OTP_REQUIRED);
 *   5. the access token is used up (one QR check, one entry);
 *   6. createEntry re-checks the campaign, the store and the one-entry-per-customer rule.
 *
 * The store comes from the access token the server signed, never from the body.
 *
 * Body: { campaignId, accessToken, customerName, customerMobile, customerEmail?, gender?,
 *         dateOfBirth?, otp, consent, marketingConsent?, latitude?, longitude?, accuracy? }
 */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const body = await readJson(request);
    const now = new Date();
    const access = requireEntryAccess(body.accessToken, entrySessionId(request), body.campaignId, now);
    await enforce(`ld:participate:ip:${clientIp(request)}`, RATE_LIMITS.participatePerIp, now.getTime());

    validateEntryInput({
      customerName: body.customerName,
      customerMobile: body.customerMobile,
      customerEmail: body.customerEmail,
      consent: body.consent,
      source: 'qr',
    });
    const campaign = await loadOpenCampaign(access.campaignId, now, 'qr');
    await assertNotRegistered(campaign, body.customerMobile);

    const otpRequired = LUCKY_DRAW_MOBILE_OTP_REQUIRED === true;
    if (otpRequired) await verifyMobileOtp({ campaignId: campaign._id, phone: body.customerMobile, code: body.otp, now });
    await consumeEntryAccess(access, now);

    const result = await createEntry(
      {
        campaignId: access.campaignId,
        storeId: access.storeId,
        verificationMode: access.mode,
        mobileVerified: otpRequired,
        customerName: body.customerName,
        customerMobile: body.customerMobile,
        customerEmail: body.customerEmail,
        gender: body.gender ?? null,
        dateOfBirth: body.dateOfBirth ?? null,
        consent: body.consent,
        marketingConsent: body.marketingConsent === true,
        latitude: body.latitude,
        longitude: body.longitude,
        accuracy: body.accuracy,
        // A keyed hash only, so admins can spot many entries from one network without storing the IP.
        clientIpHash: hashSecret('client-ip', clientIp(request)).slice(0, 32),
        source: 'qr',
      },
      now,
    );

    const { smsSent: confirmationSent, emailSent } = await confirmEntry({
      drawId: result.drawId,
      customerPhone: result.entry.customerPhone,
      customerEmail: result.entry.customerEmail,
      campaignName: result.campaignName,
      entryNumber: result.entryNumber,
      entryCode: result.entryCode,
      storeName: result.storeName,
      drawDate: result.drawDate,
    });

    return ok(
      {
        entryCode: result.entryCode,
        entryNumber: result.entryNumber,
        customerName: result.entry.customerName,
        campaignName: result.campaignName,
        storeName: result.storeName,
        storeCity: result.storeCity,
        registeredAt: result.registeredAt,
        drawDate: result.drawDate,
        totalEntries: result.totalEntries,
        notice: DATE_CHANGE_NOTICE,
        confirmationSent,
        emailSent,
      },
      201,
    );
  } catch (err) {
    return errorResponse(err);
  }
}
