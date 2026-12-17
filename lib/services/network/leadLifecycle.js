/**
 * Lead stages that move on their own (lib/leadStages.js):
 *  - Converted → Activated when the converted retailer's first campaign goes live
 *    (an Instant Win campaign becomes active, or a Lucky Draw leaves draft).
 *
 * Called from the places campaigns go live and from the convert action. It only ever moves
 * Converted leads, so calling it again (or for a retailer with no lead) changes nothing, and
 * it never throws: a campaign must never fail to go live because of a lead update.
 */
import Lead from '@/models/leadModel';
import { campaignActivity } from './retailerStatus';

export async function markRetailerActivated(merchantId, { now = new Date() } = {}) {
  if (!merchantId) return 0;
  try {
    const res = await Lead.updateMany(
      { convertedRetailerId: merchantId, status: 'Converted' },
      {
        $set: { status: 'Activated', activatedAt: now, stageChangedAt: now },
        $push: { timeline: { event: 'activated', detail: 'First campaign went live', createdAt: now, updatedAt: now } },
      }
    );
    return res.modifiedCount ?? 0;
  } catch (error) {
    console.error('[leadLifecycle] could not mark leads activated:', error);
    return 0;
  }
}

/** For a retailer that may already be live (e.g. converting a lead to an existing retailer). */
export async function activateIfLive(merchantId) {
  try {
    const activity = (await campaignActivity([merchantId])).get(String(merchantId));
    if (activity?.activated) return markRetailerActivated(merchantId);
  } catch (error) {
    console.error('[leadLifecycle] could not check campaign activity:', error);
  }
  return 0;
}
