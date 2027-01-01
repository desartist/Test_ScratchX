import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { ConflictError } from '@/lib/errors';

/**
 * A retailer has at most ONE active Lucky Draw at a time (the owner's rule, 2026-12-30).
 *
 * "Active" is status 'active' with entries still open or opening later. A draw whose entries have
 * closed and only waits for its winners does not count, nor do drafts, paused or finished ones.
 *
 * Two things enforce it, on every way a draw can become active (starting, resuming, lifting a
 * suspension): a look for another active draw, which also sees draws from before this rule; and
 * `activeSlot`, unique per retailer in the database, so two starts at the same moment can't both win.
 * The slot is not given back when a draw is paused, closes or ends: whoever starts next frees it.
 */

const isDuplicateKey = (error) => error?.code === 11000;

/** The retailer's other active draws, the last started first. */
export function otherActiveDraws(merchantId, exceptId, now = new Date()) {
  return LuckyDrawCampaign.find({ merchantId, _id: { $ne: exceptId }, status: 'active', endDate: { $gt: now } })
    .select('name startDate endDate activeSlot')
    .sort({ startDate: -1, _id: -1 })
    .lean();
}

/** The refusal, naming the active draw; `more`: how many others, for retailers from before the rule. */
export function anotherDrawActive(active, more = 0) {
  const error = new ConflictError(
    active
      ? `Only one Lucky Draw can be active at a time. “${active.name}”${more ? ` and ${more} more are` : ' is'} active now. Pause ${more ? 'them' : 'it'} first.`
      : 'Only one Lucky Draw can be active at a time. Another one was just started. Refresh to see it.',
  );
  error.code = 'ANOTHER_DRAW_ACTIVE';
  error.details = active ? { activeDraw: { id: String(active._id), name: active.name, more } } : null;
  return error;
}

/** Takes the slot from draws that no longer need it: paused, stopped, finished, or entries closed. */
async function freeSlot(merchantId, now) {
  await LuckyDrawCampaign.updateMany(
    { merchantId, activeSlot: true, $or: [{ status: { $ne: 'active' } }, { endDate: { $lte: now } }] },
    { $unset: { activeSlot: 1 } },
  );
}

/**
 * Runs `save({ activeSlot: true })`, which must make the draw active and store the field in the same
 * write. Throws ANOTHER_DRAW_ACTIVE when another draw got there first.
 */
export async function withActiveSlot({ merchantId, campaignId, now = new Date() }, save) {
  await freeSlot(merchantId, now);
  try {
    return await save({ activeSlot: true });
  } catch (error) {
    if (!isDuplicateKey(error) || !(error.keyPattern?.merchantId || /one_active_draw/.test(error.message))) throw error;
    const [active, ...rest] = await otherActiveDraws(merchantId, campaignId, now);
    throw anotherDrawActive(active, rest.length);
  }
}

/** Pauses the given draws, to make way for another one. Returns those that really were active. */
export async function pauseDraws(draws) {
  const paused = [];
  for (const draw of draws) {
    const result = await LuckyDrawCampaign.updateOne({ _id: draw._id, status: 'active' }, { $set: { status: 'paused' }, $unset: { activeSlot: 1 } });
    if (result.modifiedCount) paused.push(draw);
  }
  return paused;
}

/**
 * The other draw could not be started after all: these go back to active. If yet another draw took
 * the slot meanwhile they stay paused, so there is still only one.
 */
export async function reactivateDraws(merchantId, draws, now = new Date()) {
  if (!draws.length) return;
  const [first, ...rest] = draws;
  const back = (draw, extra = {}) => LuckyDrawCampaign.updateOne({ _id: draw._id, status: 'paused' }, { $set: { status: 'active', ...extra } });
  try {
    await withActiveSlot({ merchantId, campaignId: first._id, now }, (slot) => back(first, slot));
  } catch (error) {
    if (error.code === 'ANOTHER_DRAW_ACTIVE') return;
    throw error;
  }
  // Only for a retailer who had several active draws from before the rule.
  for (const draw of rest) await back(draw);
}
