import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse } from '@/lib/luckyDraw/response';
import { maskPhone, rememberedCustomer } from '@/lib/luckyDraw/rememberedCustomer';
import { ticketEntryId } from '@/lib/luckyDraw/ticketLink';
import { getPublicCampaign } from '@/lib/services/luckyDraw/publicService';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';

/**
 * Public. The Lucky Draw entry page's data. When this phone remembers a verified customer for
 * this shop ("Welcome back", ld_me cookie), it also says who (first name + masked mobile only)
 * and their latest ticket in this draw, so the page can show "Your Ticket Number" and skip the
 * code. `?ticket=` (the signed link in the ticket and reminder emails, lib/luckyDraw/ticketLink) shows
 * that one ticket on any device. Nothing about anyone else, and no full mobile or email.
 */
export async function GET(request, { params }) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const { id } = await params;
    const campaign = await getPublicCampaign(id);

    const owner = await LuckyDrawCampaign.findById(id).select('merchantId assignedStores').lean();
    const me = owner ? rememberedCustomer(request, owner.merchantId) : null;
    let rememberedCustomerInfo = null;
    let myEntry = null;
    if (me) rememberedCustomerInfo = { name: me.name, maskedMobile: maskPhone(me.phone) };
    const shown = { campaignId: id, status: { $ne: 'disqualified' } };
    const linkedId = ticketEntryId(new URL(request.url).searchParams.get('ticket'), id);
    const entry =
      (linkedId && (await LuckyDrawEntry.findOne({ ...shown, _id: linkedId }).lean())) ||
      (me && (await LuckyDrawEntry.findOne({ ...shown, customerPhone: me.phone }).sort({ createdAt: -1 }).lean()));
    if (entry) {
      const store = (owner?.assignedStores || []).find((s) => String(s.storeId) === String(entry.storeId));
      myEntry = {
        entryCode: entry.entryCode,
        entryNumber: entry.entryNumber,
        customerName: entry.customerName,
        storeName: store?.storeName || null,
        storeCity: store?.city || null,
        billAmount: entry.billAmount,
        registeredAt: entry.createdAt,
        campaignName: campaign.name,
        drawDate: campaign.revealDate || campaign.drawDate,
        // A ticket link shows that one ticket; this phone's own customer sees how many they have.
        totalEntries: String(entry._id) === linkedId ? 1 : await LuckyDrawEntry.countDocuments({ ...shown, customerPhone: entry.customerPhone }),
        emailSent: entry.ticketEmail?.status === 'sent',
      };
    }
    return ok({ ...campaign, rememberedCustomer: rememberedCustomerInfo, myEntry });
  } catch (err) {
    return errorResponse(err);
  }
}
