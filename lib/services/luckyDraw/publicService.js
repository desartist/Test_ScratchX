import Account from '@/models/accountModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import { NotFoundError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { LUCKY_DRAW_EMAIL_OTP_REQUIRED } from '@/lib/featureFlags';
import { DATE_CHANGE_NOTICE, DEFAULT_ENTRY_RULE, QR_ENTRY_DRAW_TYPES, TERMS_VERSION } from '@/lib/luckyDraw/constants';
import { prizeLevelLabel } from '@/lib/luckyDraw/display';
import { toSocialLinkList } from '@/lib/brandLinks';
import { previousDrawDate } from './openDraw';
import { entryCodeChannel } from './emailOtpService';

/** Everything the public entry page needs, and nothing internal (no merchant id, no addresses or coordinates). */
export async function getPublicCampaign(campaignId, now = new Date()) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findById(campaignId).lean();
  // Drafts are private until the owner publishes them.
  if (!campaign || campaign.status === 'draft') throw new NotFoundError('Lucky Draw not found');

  const [draw, merchant] = await Promise.all([
    LuckyDraw.findOne({ campaignId, status: 'scheduled' }).lean(),
    Account.findById(campaign.merchantId).select('profile.businessModel socialLinks').lean(),
  ]);

  return {
    id: String(campaign._id),
    name: campaign.name,
    description: campaign.description,
    bannerUrl: campaign.bannerUrl || null,
    status: campaign.status,
    isOpen: campaign.status === 'active' && now >= campaign.startDate && now <= campaign.endDate,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    drawDate: draw?.drawDate ?? null,
    previousDrawDate: previousDrawDate(draw),
    revealDate: draw?.drawDate ?? campaign.revealDate ?? campaign.endDate,
    drawType: campaign.drawType,
    takesQrEntries: QR_ENTRY_DRAW_TYPES.includes(campaign.drawType),
    minBillAmount: campaign.minBillAmount ?? 0,
    prizes: [...campaign.prizeTiers]
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank, prizeDescription, prizeValue, quantity, imageUrl }) => ({
        rank,
        level: prizeLevelLabel(rank),
        prizeDescription,
        prizeValue: prizeValue || 0,
        quantity: quantity || 1,
        imageUrl: imageUrl || null,
      })),
    stores: campaign.assignedStores
      .filter((s) => s.status === 'active')
      .map(({ storeId, storeName, city, state }) => ({ storeId: String(storeId), storeName, city: city || null, state: state || null })),
    // Optional extra GPS check, off unless the owner switched it on. Wholesale merchants sell to
    // other businesses, so the "customer is at the store" GPS rule never applies to them.
    requiresLocation: campaign.requireLocation === true && merchant?.profile?.businessModel !== 'Wholesale',
    entryRule: campaign.entryRule || DEFAULT_ENTRY_RULE,
    customerFields: {
      gender: campaign.customerFields?.gender || 'off',
      dateOfBirth: campaign.customerFields?.dateOfBirth || 'off',
    },
    // The verification code goes by email, so the form asks for the email.
    // A code is needed to enter: on WhatsApp when it is set up (email then optional), else by email.
    codeRequired: LUCKY_DRAW_EMAIL_OTP_REQUIRED === true,
    codeChannel: LUCKY_DRAW_EMAIL_OTP_REQUIRED === true ? entryCodeChannel() : null,
    emailOtpRequired: LUCKY_DRAW_EMAIL_OTP_REQUIRED === true && entryCodeChannel() === 'email',
    termsVersion: TERMS_VERSION,
    notice: DATE_CHANGE_NOTICE,
    // The retailer's own social pages (Settings → Social Media) — checked links only.
    socialLinks: toSocialLinkList(merchant?.socialLinks),
  };
}
