/**
 * Pausing and resuming a retailer's campaign on a Super Distributor's request (P1 step 5).
 * The Super Distributor never changes a campaign directly; ScratchX approves, then this runs
 * the same rules the retailer's own pause/resume follows:
 *  - Instant Win: active ⇄ paused (CampaignService.canTransitionToStatus); resuming needs the
 *    end date still ahead.
 *  - Lucky Draw: active ⇄ paused (a ScratchX suspension is separate); resuming runs the
 *    go-live checks (plan, end date, prize, active-draw limit) and reopens its next draw.
 * The retailer is told either way.
 */
import mongoose from 'mongoose';
import Campaign from '@/models/campaignModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, ConflictError, NotFoundError } from '@/lib/errors';
import CampaignService from '@/lib/campaignService';
import { assertInScope } from '@/lib/services/network/scope';
import { opt, label } from './helpers';

const KINDS = {
  instant_win: { Model: Campaign, name: (c) => c.campaignName, what: 'Instant Win campaign' },
  lucky_draw: { Model: LuckyDrawCampaign, name: (c) => c.name, what: 'Lucky Draw' },
};

async function loadCampaign(scope, payload, session) {
  const kind = KINDS[payload?.campaignKind];
  if (!kind) throw new ValidationError('Choose the campaign.');
  if (!mongoose.isValidObjectId(payload?.campaignId)) throw new ValidationError('Choose the campaign.');
  const campaign = await kind.Model.findById(payload.campaignId).session(session || null).lean();
  if (!campaign || campaign.isDeleted) throw new NotFoundError('Campaign not found');
  await assertInScope(scope, 'merchant', campaign.merchantId); // 404 outside the network
  return { kind, campaign };
}

function checkTransition(kindKey, campaign, to, now) {
  const from = campaign.status;
  const ok = kindKey === 'instant_win' ? CampaignService.canTransitionToStatus(from, to) && from !== 'draft' : (to === 'paused' && from === 'active') || (to === 'active' && from === 'paused');
  if (!ok) {
    if (from === 'suspended') throw new ConflictError('ScratchX has suspended this Lucky Draw; that is handled separately.');
    throw new ConflictError(`This campaign is ${from}, so it can’t be ${to === 'paused' ? 'paused' : 'resumed'}.`);
  }
  if (to === 'active' && new Date(campaign.endDate) <= now) throw new ConflictError('This campaign’s end date has passed, so it can’t be resumed.');
}

function makeType(to) {
  const verb = to === 'paused' ? 'Pause' : 'Resume';
  return {
    label: `${verb} a campaign`,
    requesterRoles: ['Super_Distributor'],
    async validate(payload, { scope }) {
      const { kind, campaign } = await loadCampaign(scope, payload);
      checkTransition(payload.campaignKind, campaign, to, new Date());
      const retailer = await Account.findById(campaign.merchantId).select('name email profile.storeName businessInfo.businessName').lean();
      return {
        payload: { campaignKind: payload.campaignKind, campaignId: String(campaign._id) },
        subjectType: payload.campaignKind === 'instant_win' ? 'Campaign' : 'LuckyDrawCampaign',
        subjectId: String(campaign._id),
        subjectLabel: `${kind.name(campaign)} (${label(retailer)})`,
        snapshot: { kind: kind.what, status: campaign.status, retailer: label(retailer), endDate: campaign.endDate },
      };
    },
    async execute(payload, { session, requesterScope }) {
      const now = new Date();
      const { kind, campaign } = await loadCampaign(requesterScope, payload, session);
      checkTransition(payload.campaignKind, campaign, to, now);
      if (to === 'active' && payload.campaignKind === 'lucky_draw') {
        // Loaded here, not at the top: the Lucky Draw services pull in the plan guard (and its
        // database connection), which every other approval type has no need of.
        const { assertCanGoLive } = await import('@/lib/services/luckyDraw/campaignService');
        await assertCanGoLive(campaign, now);
      }
      const done = await kind.Model.updateOne({ _id: campaign._id, status: campaign.status }, { $set: { status: to } }, opt(session));
      if (done.modifiedCount !== 1) throw new ConflictError('The campaign changed meanwhile. Check it and try again.');
      return { campaignKind: payload.campaignKind, campaignId: String(campaign._id), merchantId: String(campaign.merchantId), name: kind.name(campaign), before: { status: campaign.status }, after: { status: to } };
    },
    // After it commits: reopen a resumed Lucky Draw's next draw, and tell the retailer.
    async after(result) {
      if (to === 'active' && result.campaignKind === 'lucky_draw') {
        try {
          const { ensureOpenDraw } = await import('@/lib/services/luckyDraw/openDraw');
          const campaign = await LuckyDrawCampaign.findById(result.campaignId).lean();
          if (campaign) await ensureOpenDraw(campaign, new Date());
        } catch (error) {
          // The next entry opens the draw anyway (entryService calls ensureOpenDraw too).
          console.error('[Approvals] reopening the Lucky Draw’s next draw failed:', error);
        }
      }
      await Notification.create({
        ownerId: result.merchantId,
        ownerType: 'merchant',
        type: 'system_alert',
        title: to === 'paused' ? 'ScratchX paused one of your campaigns' : 'ScratchX resumed one of your campaigns',
        message:
          to === 'paused'
            ? `"${result.name}" is paused, so customers can’t take part for now. Your distributor or ScratchX support can tell you more.`
            : `"${result.name}" is live again.`,
        severity: to === 'paused' ? 'high' : 'info',
        actionUrl: result.campaignKind === 'lucky_draw' ? `/lucky-draws/${result.campaignId}` : `/campaign/${result.campaignId}`,
        actionText: 'Open campaign',
      });
    },
  };
}

export const CAMPAIGN_PAUSE = makeType('paused');
export const CAMPAIGN_RESUME = makeType('active');
