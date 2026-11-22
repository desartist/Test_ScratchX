import mongoose from 'mongoose';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import Store from '@/models/storeModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { QR_ENTRY_DRAW_TYPES } from '@/lib/luckyDraw/constants';

/** Attaches a stable machine-readable code to a service error (the API returns it as `code`). */
export function withCode(error, code) {
  error.code = code;
  return error;
}

/**
 * The checks every entry passes, whichever way it arrives (QR or staff), and that the QR
 * verify step runs before it hands out an access token. All of it is read from the
 * database: nothing the browser sends about the campaign is trusted.
 */
export async function loadOpenCampaign(campaignId, now = new Date(), source = 'qr') {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findById(campaignId).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');
  assertCampaignOpen(campaign, now, source);
  return campaign;
}

export function assertCampaignOpen(campaign, now = new Date(), source = 'qr') {
  if (campaign.status !== 'active') throw withCode(new ConflictError('This Lucky Draw is not open for entries right now'), 'NOT_OPEN');
  if (now < campaign.startDate) throw withCode(new ConflictError('This Lucky Draw has not started yet'), 'NOT_STARTED');
  if (now > campaign.endDate) throw withCode(new ConflictError('This Lucky Draw has ended'), 'ENDED');
  if (source === 'qr' && !QR_ENTRY_DRAW_TYPES.includes(campaign.drawType)) {
    throw withCode(
      new ConflictError('This draw takes entries at the store counter. Please ask the staff to add your entry.'),
      'COUNTER_ONLY',
    );
  }
  if (source === 'staff' && campaign.drawType === 'digital') {
    throw new ConflictError('This draw only takes entries by QR code. Ask the customer to scan the QR code.');
  }
}

/**
 * The store's snapshot in this campaign, after checking the store is assigned to the campaign,
 * active in the campaign, and still an active store of the same merchant right now.
 */
export async function assertStoreTakesEntries(campaign, storeId) {
  const notHere = () => withCode(new ValidationError('This QR code is not for a store in this draw.'), 'WRONG_STORE');
  if (!storeId || !mongoose.isValidObjectId(String(storeId))) throw notHere();
  const snapshot = (campaign.assignedStores || []).find((s) => String(s.storeId) === String(storeId));
  if (!snapshot) throw notHere();
  if (snapshot.status !== 'active') {
    throw withCode(new ConflictError('This store is not taking entries for this draw right now.'), 'STORE_INACTIVE');
  }
  const live = await Store.findOne({ _id: storeId, merchant_id: campaign.merchantId, status: 'active' }).select('_id').lean();
  if (!live) throw withCode(new ConflictError('This store is not taking entries right now.'), 'STORE_INACTIVE');
  return snapshot;
}
