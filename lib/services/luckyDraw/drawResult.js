import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError } from '@/lib/errors';
import { CLAIM_EXPIRY_DAYS, DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';
import { uniqueClaimCodes } from './claimCode';
import { notifyPendingWinners } from './winnerNotifications';
import { recordAudit } from './auditService';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Marks the given entries 'winner' and the draw's other eligible entries 'non_winner'. */
export async function markEntryResults(drawId, winnerEntryIds, { final = true } = {}) {
  if (winnerEntryIds.length) {
    await LuckyDrawEntry.updateMany({ _id: { $in: winnerEntryIds } }, { $set: { status: 'winner' } });
  }
  if (final) {
    await LuckyDrawEntry.updateMany({ drawId, ...DRAWABLE_ENTRY_FILTER, status: { $nin: ['winner', 'disqualified', 'pending_verification'] } }, { $set: { status: 'non_winner' } });
  }
}

/**
 * Claims a scheduled draw atomically (so two clicks, or cron and the owner at once, cannot both
 * finish it), lets the caller pick the winners, then saves them, completes the draw, ends the
 * campaign and texts the winners. Rolls everything back if saving the winners fails partway.
 *
 * Shared by drawService.runDraw (random digital/live draws) and pickService.saveWinnerPicks
 * (hand-picked Physical draws) — the only two places a draw is actually finished.
 *
 * `build(claimedDraw)` is called only after the claim succeeds, and must return:
 *   - campaign: the LuckyDrawCampaign (lean) the draw belongs to
 *   - winners: [{ rank, entry, prizeDescription, prizeValue, hiddenUntilReveal? }]
 *       entry is the LuckyDrawEntry (lean) that won; hiddenUntilReveal defaults to false
 *   - entryCount: how many entries the draw had
 *   - reveal: the draw's `reveal` field to set
 *   - randomSeed: optional; set on the draw only when given (picked draws have none)
 * Throwing inside `build` rolls the claim back and rethrows.
 */
export async function claimAndFinishDraw(
  drawId,
  { triggeredBy, alreadyClaimedMessage, now = new Date(), winnerSort = { rank: 1 }, logLabel = '[LuckyDraw] winner notification pass failed', build },
) {
  const claimed = await LuckyDraw.findOneAndUpdate(
    { _id: drawId, status: 'scheduled' },
    { $set: { status: 'running', triggeredBy } },
    { new: true },
  );
  if (!claimed) throw new ConflictError(alreadyClaimedMessage);

  let finished;
  try {
    const { campaign, winners, entryCount, reveal, audit } = await build(claimed);
    finished = { campaign, winners };
    const storeNames = new Map((campaign.assignedStores || []).map((s) => [String(s.storeId), s.storeName]));

    const expiresAt = new Date(now.getTime() + CLAIM_EXPIRY_DAYS * DAY_MS);
    let winnerCount = 0;
    if (winners.length > 0) {
      const claimCodes = await uniqueClaimCodes(winners.length, { now });
      const created = await LuckyDrawWinner.insertMany(
        winners.map((w, i) => ({
          drawId: claimed._id,
          campaignId: campaign._id,
          merchantId: campaign.merchantId,
          rank: w.rank,
          entryId: w.entry._id,
          customerName: w.entry.customerName,
          customerPhone: w.entry.customerPhone,
          customerEmail: w.entry.customerEmail || null,
          prizeDescription: w.prizeDescription,
          prizeValue: w.prizeValue || 0,
          claimCode: claimCodes[i],
          expiresAt,
          hiddenUntilReveal: !!w.hiddenUntilReveal,
          entryCode: w.entry.entryCode || null,
          storeId: w.entry.storeId || null,
          storeName: storeNames.get(String(w.entry.storeId)) || null,
          workflowStatus: 'selected',
          workflowHistory: [{ status: 'selected', note: '', at: now, byAccountId: triggeredBy?.accountId || null }],
        })),
      );
      winnerCount = created.length;
    }

    const set = {
      status: 'completed',
      executedAt: now,
      prizeTiersSnapshot: campaign.prizeTiers,
      entryCount,
      winnerCount,
      reveal,
      audit: audit || {
        algorithmVersion: 'owner-picked',
        eligibleEntryCount: entryCount,
        selectedWinnerCount: winnerCount,
        prizeAllocation: [],
        initiatedByAccountId: triggeredBy?.accountId || null,
        completedAt: now,
      },
    };

    await LuckyDraw.updateOne({ _id: claimed._id }, { $set: set });
    // A campaign has exactly one draw, so finishing it finishes the lucky draw.
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'ended' } });
  } catch (error) {
    // Put everything back so the draw can be finished again cleanly.
    await LuckyDrawWinner.deleteMany({ drawId: claimed._id });
    // Everything the finished draw wrote is cleared too, so the draw reads exactly as before.
    await LuckyDraw.updateOne(
      { _id: claimed._id },
      { $set: { status: 'scheduled', entryCount: 0, winnerCount: 0, prizeTiersSnapshot: [] }, $unset: { triggeredBy: 1, executedAt: 1, reveal: 1, audit: 1 } },
    );
    throw error;
  }

  await recordAudit({
    campaignId: finished.campaign._id,
    merchantId: finished.campaign.merchantId,
    drawId: claimed._id,
    action: 'draw_completed',
    actorAccountId: triggeredBy?.accountId || null,
    details: { source: triggeredBy?.source, winners: finished.winners.length },
  });

  // Entry statuses: winners become 'winner', everyone else in the draw 'non_winner'. A live reveal's
  // winners are still secret, so its entries are marked as each prize is revealed (liveRevealService).
  if (!finished.winners.some((w) => w.hiddenUntilReveal)) {
    try {
      await markEntryResults(claimed._id, finished.winners.map((w) => w.entry._id));
    } catch (error) {
      console.error('[LuckyDraw] could not mark entry results', error.message);
    }
  }

  let notified = { sent: 0, failed: 0 };
  try {
    // Hidden (live reveal) winners are skipped here; they are texted as their prize is revealed.
    notified = await notifyPendingWinners({ drawId: claimed._id, now });
  } catch (error) {
    console.error(logLabel, error.message);
  }

  const [completed, winnerDocs] = await Promise.all([
    LuckyDraw.findById(claimed._id).lean(),
    LuckyDrawWinner.find({ drawId: claimed._id }).sort(winnerSort).lean(),
  ]);
  return { draw: completed, winners: winnerDocs, notified };
}
