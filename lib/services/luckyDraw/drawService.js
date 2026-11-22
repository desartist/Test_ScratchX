import crypto from 'crypto';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { DRAW_ALGORITHM_VERSION, DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';
import { createSeededRng, cryptoRng, expandInDrawOrder, selectWinners } from './winnerSelection';
import { assertDrawOwner } from './openDraw';
import { claimAndFinishDraw } from './drawResult';

/** SHA-256 of the sorted ids of the entries that could win: lets an audit confirm the input set. */
export function entriesDigest(entries) {
  return crypto
    .createHash('sha256')
    .update(entries.map((e) => String(e._id)).sort().join(','))
    .digest('hex');
}

/** How many winners each prize level got, for the draw's audit record. */
export function prizeAllocation(prizeTiers, winners) {
  return [...prizeTiers]
    .sort((a, b) => a.rank - b.rank)
    .map((t) => ({ rank: t.rank, prizeDescription: t.prizeDescription, quantity: t.quantity || 1, awarded: winners.filter((w) => w.rank === t.rank).length }));
}

/**
 * A draw may only run once entries have closed, for a campaign that is active or paused (not a
 * draft, cancelled, suspended or already finished).
 */
export function assertCampaignDrawable(campaign, now = new Date()) {
  if (campaign.status === 'cancelled') throw new ConflictError('This Lucky Draw was cancelled, so it cannot be drawn');
  if (campaign.status === 'suspended') throw new ConflictError('This Lucky Draw is suspended by ScratchX. Contact support.');
  if (!['active', 'paused'].includes(campaign.status)) throw new ConflictError('This Lucky Draw cannot be drawn now');
  if (now < new Date(campaign.endDate)) {
    throw new ConflictError(`Entries are still open until ${new Date(campaign.endDate).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}. You can draw once they close.`);
  }
}

/**
 * Runs a campaign's draw: claims it atomically, picks winners, ends the campaign, then texts winners.
 * The atomic claim means two clicks on "Run draw" (or two tabs) cannot both run it.
 *
 * Winners come from the operating system's cryptographically secure generator. Each eligible entry
 * is one ticket; a customer who wins leaves the pool, so nobody wins twice; prizes are filled from
 * the Grand Prize down. The draw keeps an audit record (algorithm version, counts, prize allocation
 * and a digest of the entries that could win); no seed or secret is stored. `seed` exists only so
 * tests can get a repeatable result.
 *
 * Live online draws: the winners are stored hidden and nobody is texted yet; the owner then reveals
 * one prize at a time (see liveRevealService).
 */
export async function runDraw(drawId, { source, accountId = null, now = new Date(), seed = null } = {}) {
  requireObjectId(drawId, 'Draw not found');

  return claimAndFinishDraw(drawId, {
    triggeredBy: { source, accountId },
    alreadyClaimedMessage: 'This draw is not waiting to run. It may have already run.',
    now,
    logLabel: '[LuckyDraw] winner notification pass failed',
    build: async (draw) => {
      const campaign = await LuckyDrawCampaign.findById(draw.campaignId).lean();
      if (!campaign) throw new NotFoundError('Lucky Draw not found');
      const live = campaign.drawType === 'live_online';

      const entries = await LuckyDrawEntry.find({ drawId: draw._id, ...DRAWABLE_ENTRY_FILTER }).sort({ _id: 1 }).lean();
      // Grand prize first, so whoever wins it cannot also win a smaller prize.
      const slots = expandInDrawOrder([...campaign.prizeTiers].sort((a, b) => a.rank - b.rank));
      const selected = selectWinners(entries, slots, seed ? createSeededRng(seed) : cryptoRng, { ordered: true });

      return {
        campaign,
        winners: selected.map((w) => ({
          rank: w.rank,
          entry: w.entry,
          prizeDescription: w.prizeDescription,
          prizeValue: w.prizeValue,
          hiddenUntilReveal: live,
        })),
        entryCount: entries.length,
        audit: {
          algorithmVersion: seed ? `${DRAW_ALGORITHM_VERSION}-seeded-test` : DRAW_ALGORITHM_VERSION,
          eligibleEntryCount: entries.length,
          selectedWinnerCount: selected.length,
          entriesDigest: entriesDigest(entries),
          prizeAllocation: prizeAllocation(campaign.prizeTiers, selected),
          initiatedByAccountId: accountId,
          completedAt: now,
        },
        // Digital draws are shown in full as soon as they run; a live reveal starts with nothing shown.
        reveal: live
          ? { revealedCount: 0, startedAt: now }
          : { revealedCount: campaign.prizeTiers.length, startedAt: now, completedAt: now },
      };
    },
  });
}

const RUN_REFUSED = {
  physical: 'Physical draws are held in your shop. Use Pick winners to record who won.',
  live_online: 'Live online draws are started from the live reveal page.',
};

/** The owner's "Run draw" button. Only digital draws pick every winner in one go, after entries close. */
export async function runOwnerDraw(merchantId, drawId, { now = new Date(), seed = null } = {}) {
  const { campaign } = await assertDrawOwner(drawId, merchantId);
  if (campaign.drawType !== 'digital') {
    throw new ConflictError(RUN_REFUSED[campaign.drawType] || 'This draw cannot be run from here.');
  }
  assertCampaignDrawable(campaign, now);
  return runDraw(drawId, { source: 'manual', accountId: merchantId, now, seed });
}
