import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse } from '@/lib/luckyDraw/response';
import { maskPhone, rememberedCustomer } from '@/lib/luckyDraw/rememberedCustomer';
import { getPublicCampaign } from '@/lib/services/luckyDraw/publicService';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';

/**
 * Public. The Lucky Draw entry page's data. When this phone remembers a verified customer for
 * this shop ("Welcome back", ld_me cookie), it also says who (first name + masked mobile only)
 * and their latest ticket in this draw, so the page can show "Your Ticket Number" and skip the
 * code. Nothing about anyone else, and no full mobile or email.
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
    if (me) {
      rememberedCustomerInfo = { name: me.name, maskedMobile: maskPhone(me.phone) };
      const [entry, count] = await Promise.all([
        LuckyDrawEntry.findOne({ campaignId: id, customerPhone: me.phone, status: { $ne: 'disqualified' } }).sort({ createdAt: -1 }).lean(),
        LuckyDrawEntry.countDocuments({ campaignId: id, customerPhone: me.phone, status: { $ne: 'disqualified' } }),
      ]);
      if (entry) {
        const store = (owner.assignedStores || []).find((s) => String(s.storeId) === String(entry.storeId));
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
          totalEntries: count,
        };
      }
    }
    return ok({ ...campaign, rememberedCustomer: rememberedCustomerInfo, myEntry });
  } catch (err) {
    return errorResponse(err);
  }
}
