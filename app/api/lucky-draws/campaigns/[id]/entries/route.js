import { LUCKY_DRAW_COUNTER_ENTRIES_ENABLED } from '@/lib/featureFlags';
import { ok, fail, errorResponse, readJson, requireEntryStaff, requireMerchant } from '@/lib/luckyDraw/http';
import { entryQuery } from '@/lib/luckyDraw/entryQuery';
import { listEntries } from '@/lib/services/luckyDraw/entryListService';
import { addStaffEntry } from '@/lib/services/luckyDraw/staffEntryService';
import { confirmEntry } from '@/lib/services/luckyDraw/entryService';

/**
 * The owner's entries table. ?q= searches by LD entry id, entry number, mobile ending, name or email;
 * ?storeId=, ?status=, ?from=&to= (IST days, YYYY-MM-DD) filter; ?page=&limit= page through.
 */
export async function GET(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    return ok(await listEntries(merchantId, id, entryQuery(request)));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Staff type in a customer's entry at the counter (only while LUCKY_DRAW_COUNTER_ENTRIES_ENABLED). */
export async function POST(request, { params }) {
  if (LUCKY_DRAW_COUNTER_ENTRIES_ENABLED !== true) return fail('Customers enter by scanning the store QR code', 404);
  try {
    const { error, account } = await requireEntryStaff();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const result = await addStaffEntry({
      account,
      campaignId: id,
      customerName: body.customerName,
      customerMobile: body.customerMobile,
      customerEmail: body.customerEmail,
      billAmount: body.billAmount,
      consent: body.consent,
      marketingConsent: body.marketingConsent === true,
      gender: body.gender ?? null,
      dateOfBirth: body.dateOfBirth ?? null,
      storeId: body.storeId || null,
    });
    const { smsSent: confirmationSent, emailSent } = await confirmEntry({
      entryId: result.entry._id,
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
    return ok({ entryNumber: result.entryNumber, entryCode: result.entryCode, totalEntries: result.totalEntries, storeName: result.storeName, confirmationSent, emailSent }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
