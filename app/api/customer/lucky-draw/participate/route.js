import { connectDB } from '@/lib/connectDB';
import { LUCKY_DRAW_EMAIL_OTP_REQUIRED } from '@/lib/featureFlags';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { DATE_CHANGE_NOTICE, DEFAULT_ENTRY_RULE, RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { ValidationError } from '@/lib/errors';
import { clientIp, enforce } from '@/lib/rateLimit';
import { hashSecret } from '@/lib/luckyDraw/tokens';
import { loadOpenCampaign } from '@/lib/services/luckyDraw/entryGate';
import { consumeEntryAccess, requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { assertNotRegistered, verifyEntryCode } from '@/lib/services/luckyDraw/emailOtpService';
import { createEntry, confirmEntry, validateEntryInput } from '@/lib/services/luckyDraw/entryService';

const perBill = (campaign) => (campaign.entryRule || DEFAULT_ENTRY_RULE) === 'one_per_bill';
const billOf = (value) => (value === undefined || value === null || value === '' ? null : Number(value));

/** The bill amount a one-entry-per-bill draw needs: a positive amount, at least the draw's minimum. */
function assertBill(amount, campaign) {
  if (amount === null || !Number.isFinite(amount) || amount <= 0) throw new ValidationError('Enter the bill amount');
  const min = campaign.minBillAmount || 0;
  if (amount < min) throw new ValidationError(`Bills of ₹${min.toLocaleString('en-IN')} or more can enter this draw`);
}

/**
 * Public. Final step of a QR entry. Order matters, so a customer never loses a code to a typo:
 *   1. the entry access token from /verify (same browser session, same campaign);
 *   2. form checks (name, mobile, email, bill amount, consent) and the per-IP limit;
 *   3. already registered? (one-per-customer draws; no code is used up);
 *   4. the code emailed to the customer (LUCKY_DRAW_EMAIL_OTP_REQUIRED);
 *   5. the access token is used up (one QR check, one entry);
 *   6. createEntry re-checks the campaign, the store and the entry rule.
 *
 * One-entry-per-bill draws also ask for the bill amount. Every entry needs its own QR scan and
 * emailed code: a customer who shops again scans the store QR again for the new bill.
 *
 * The store comes from the token the server signed, never from the body.
 *
 * Body: { campaignId, accessToken, customerName, customerMobile, customerEmail?, gender?,
 *         dateOfBirth?, billAmount?, otp, consent, marketingConsent?, latitude?, longitude?, accuracy? }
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
      billAmount: billOf(body.billAmount),
      consent: body.consent,
      source: 'qr',
    });
    const campaign = await loadOpenCampaign(access.campaignId, now, 'qr');
    await assertNotRegistered(campaign, body.customerMobile);
    // Checked before the code and the QR check are used up, so a typo in the amount costs nothing.
    if (perBill(campaign)) assertBill(billOf(body.billAmount), campaign);

    const otpRequired = LUCKY_DRAW_EMAIL_OTP_REQUIRED === true;
    if (otpRequired) await verifyEntryCode({ campaignId: campaign._id, phone: body.customerMobile, email: body.customerEmail, code: body.otp, now });
    await consumeEntryAccess(access, now);

    const result = await createEntry(
      {
        campaignId: access.campaignId,
        storeId: access.storeId,
        verificationMode: access.mode,
        emailVerified: otpRequired,
        customerName: body.customerName,
        customerMobile: body.customerMobile,
        customerEmail: body.customerEmail,
        gender: body.gender ?? null,
        dateOfBirth: body.dateOfBirth ?? null,
        consent: body.consent,
        marketingConsent: body.marketingConsent === true,
        billAmount: perBill(campaign) ? billOf(body.billAmount) : null,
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
      campaignId: result.entry.campaignId,
      customerName: result.entry.customerName,
      storeCity: result.storeCity,
      registeredAt: result.registeredAt,
      billAmount: result.billAmount,
    });

    return ok(
      {
        entryCode: result.entryCode,
        entryNumber: result.entryNumber,
        customerName: result.entry.customerName,
        customerMobile: result.entry.customerPhone,
        campaignName: result.campaignName,
        storeName: result.storeName,
        storeCity: result.storeCity,
        registeredAt: result.registeredAt,
        drawDate: result.drawDate,
        billAmount: result.billAmount,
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
