import { connectDB } from '@/lib/connectDB';
import { LUCKY_DRAW_EMAIL_OTP_REQUIRED } from '@/lib/featureFlags';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { DATE_CHANGE_NOTICE, DEFAULT_ENTRY_RULE, RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { entrySessionId } from '@/lib/luckyDraw/entrySession';
import { UnauthorizedError, ValidationError } from '@/lib/errors';
import { clientIp, enforce } from '@/lib/rateLimit';
import { hashSecret, readVerifiedContactToken } from '@/lib/luckyDraw/tokens';
import { attachRememberedCustomer, rememberedCustomer } from '@/lib/luckyDraw/rememberedCustomer';
import { assertEntriesLeft } from '@/lib/services/luckyDraw/entryCredits';
import { loadOpenCampaign, withCode } from '@/lib/services/luckyDraw/entryGate';
import { consumeEntryAccess, requireEntryAccess } from '@/lib/services/luckyDraw/verificationService';
import { releaseQrCode } from '@/lib/services/luckyDraw/qrCodeService';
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
 *      then NO_ENTRIES when the retailer's add-on has none left (also before anything is used up);
 *   4. the code sent to the customer on WhatsApp (LUCKY_DRAW_EMAIL_OTP_REQUIRED);
 *   5. the QR check is used up (one live QR, one entry), and given back if the entry can't be saved;
 *   6. createEntry re-checks the campaign, the store and the entry rule.
 *
 * One-entry-per-bill draws also ask for the bill amount. Every entry needs its own QR scan and
 * code: a customer who shops again scans the store QR again for the new bill.
 *
 * The store comes from the token the server signed, never from the body.
 *
 * Step 3 of the customer flow (mobile → code via …/otp/verify → NAME, EMAIL (optional), CONSENT → ticket).
 * The contact is proven one of three ways instead of step 4's code:
 *   verifiedToken   the step-2 proof that the code was right for this mobile;
 *   remembered:true this phone verified the customer in the last 30 days for this shop ("Welcome
 *                   back"): mobile and email come from that cookie, no code needed;
 *   otp             the code itself (the earlier one-step form; still accepted).
 * A verified entry makes this phone remember the customer for 30 days (ld_me cookie).
 *
 * Body: { campaignId, accessToken, customerName, customerMobile, customerEmail?, gender?,
 *         dateOfBirth?, billAmount?, verifiedToken | remembered | otp, consent, marketingConsent?,
 *         latitude?, longitude?, accuracy? }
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
    await enforce(`ld:participate:ip:${clientIp(request)}`, RATE_LIMITS.participatePerIp, now.getTime());
    const campaign = await loadOpenCampaign(access.campaignId, now, 'qr');

    // Who is entering, and how we know the mobile is theirs (see the note above POST).
    let contact = { customerName: body.customerName, customerMobile: body.customerMobile, customerEmail: body.customerEmail };
    let verified = false;
    if (body.remembered === true) {
      const me = rememberedCustomer(request, campaign.merchantId);
      if (!me) throw withCode(new UnauthorizedError('Please verify your number again.'), 'VERIFY_AGAIN');
      const name = typeof body.customerName === 'string' && body.customerName.trim() ? body.customerName : me.name;
      contact = { customerName: name, customerMobile: me.phone, customerEmail: me.email };
      verified = true;
    } else if (body.verifiedToken) {
      const proof = readVerifiedContactToken(body.verifiedToken, { campaignId: campaign._id, sessionId, now: now.getTime() });
      if (!proof || proof.phone !== String(body.customerMobile)) {
        throw withCode(new UnauthorizedError('Your verification has expired. Please verify your number again.'), 'VERIFY_AGAIN');
      }
      verified = true;
    }

    validateEntryInput({
      customerName: contact.customerName,
      customerMobile: contact.customerMobile,
      customerEmail: contact.customerEmail,
      billAmount: billOf(body.billAmount),
      consent: body.consent,
      source: 'qr',
    });
    await assertNotRegistered(campaign, contact.customerMobile);
    await assertEntriesLeft(campaign.merchantId, now);
    // Checked before the code and the QR check are used up, so a typo in the amount costs nothing.
    if (perBill(campaign)) assertBill(billOf(body.billAmount), campaign);

    const otpRequired = LUCKY_DRAW_EMAIL_OTP_REQUIRED === true;
    if (otpRequired && !verified) {
      await verifyEntryCode({ campaignId: campaign._id, phone: contact.customerMobile, code: body.otp, now });
      verified = true;
    }
    await consumeEntryAccess(access, sessionId, now);

    const result = await createEntry(
      {
        campaignId: access.campaignId,
        storeId: access.storeId,
        qrCodeId: access.qrCodeId,
        verificationMode: access.mode,
        // The code goes to the mobile on WhatsApp, so that is what it proves.
        mobileVerified: verified,
        customerName: contact.customerName,
        customerMobile: contact.customerMobile,
        customerEmail: contact.customerEmail,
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
    ).catch(async (error) => {
      // Not saved (too far from the store, a repeated bill…): this customer can fix it and try again
      // with the same scan. Unless the code did make an entry, which is final.
      if (error.code !== 'QR_USED') {
        await releaseQrCode({ qrCodeId: access.qrCodeId, sessionId }).catch((e) => console.error('[LuckyDraw] QR release failed', e.message));
      }
      throw error;
    });

    const { smsSent: confirmationSent, emailSent } = await confirmEntry({
      entryId: result.entry._id,
      verified,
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
      totalPrizes: result.totalPrizes,
    });

    const response = ok(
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
    // "Welcome back" next time on this phone, for this shop's draws.
    if (verified) {
      attachRememberedCustomer(response, {
        merchantId: campaign.merchantId,
        phone: result.entry.customerPhone,
        email: result.entry.customerEmail,
        name: result.entry.customerName,
      });
    }
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
