import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { prizeLevelLabel } from '@/lib/luckyDraw/display';
import { CLAIM_EXPIRY_DAYS, DRAWABLE_ENTRY_FILTER, PICK_UNDO_WINDOW_MS } from '@/lib/luckyDraw/constants';
import { assertDrawOwner } from './openDraw';
import { assertCampaignDrawable } from './drawService';
import { markEntryResults } from './drawResult';
import { normalizeClaimCode, uniqueClaimCodes } from './claimCode';
import { notifyPendingWinners } from './winnerNotifications';
import { customerSmsPaused } from './notifier';
import { recordAudit } from './auditService';

/*
 * Physical draws: the owner prints the entry slips, draws them from a bowl in the shop and records
 * each winner here as the slip comes out, smallest prize first and the grand prize last.
 *
 * The draw stays `scheduled` while winners are being picked (many places look for "the open draw"
 * by that status). Progress lives in the winners themselves: each fills one slot of the draw's pick
 * plan (`draw.picking.plan`, the prize of every slot in pick order). Unique indexes on
 * { drawId, slotIndex } and { drawId, customerPhone } make two tabs picking at once safe.
 *
 * A pick can be undone for PICK_UNDO_WINDOW_MS; the winner is messaged only after that. The draw
 * completes when the owner presses Finish, or by itself once every slot is filled and the last undo
 * window has passed (checked by the pick screen, the draw page and the cron).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_FOUND = 'This ID is not in this draw. Check the slip and try again.';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const sortedTiers = (prizeTiers) => [...prizeTiers].sort((a, b) => a.rank - b.rank);

/**
 * The prize (rank) of every slot to fill, in pick order: smallest prize first, grand prize last.
 * With fewer customers than prizes, only the top slots are given (the grand prize always is).
 */
export function pickPlan(prizeTiers, people) {
  let left = Math.max(0, people);
  const given = [];
  for (const tier of sortedTiers(prizeTiers)) {
    const take = Math.min(left, tier.quantity || 1);
    for (let i = 0; i < take; i += 1) given.push(tier.rank);
    left -= take;
  }
  return given.reverse();
}

const drawableCustomers = async (drawId) => (await LuckyDrawEntry.distinct('customerPhone', { drawId, ...DRAWABLE_ENTRY_FILTER })).length;
const pickedWinners = (drawId) => LuckyDrawWinner.find({ drawId, slotIndex: { $type: 'number' } }).sort({ slotIndex: -1 }).lean();

/** The physical draw this merchant owns, still open for picking. */
async function openPhysicalDraw(merchantId, drawId, now) {
  const { draw, campaign } = await assertDrawOwner(drawId, merchantId);
  if (campaign.drawType !== 'physical') throw new ConflictError('Only physical draws have their winners picked by hand');
  if (draw.status !== 'scheduled') throw new ConflictError('This draw is finished. See the winners on the Winners tab.');
  if (now < new Date(campaign.endDate)) throw new ConflictError('You can pick the winners once entries close');
  assertCampaignDrawable(campaign, now);
  return { draw, campaign };
}

/** Saves the pick plan on the first pick. If two tabs race, both use whichever plan was saved first. */
async function ensurePlan(draw, campaign, accountId, now) {
  if (draw.picking?.plan?.length) return draw.picking.plan;
  const people = await drawableCustomers(draw._id);
  if (people === 0) throw new ConflictError('Nobody entered this draw, so there is no one to pick');
  const plan = pickPlan(campaign.prizeTiers, people);
  const saved = await LuckyDraw.findOneAndUpdate(
    { _id: draw._id, status: 'scheduled', 'picking.plan.0': { $exists: false } },
    { $set: { 'picking.plan': plan, 'picking.startedAt': now, 'picking.startedByAccountId': accountId } },
    { new: true },
  ).lean();
  if (saved) return saved.picking.plan;
  const current = await LuckyDraw.findById(draw._id).select('picking status').lean();
  if (current?.status !== 'scheduled' || !current?.picking?.plan?.length) throw new ConflictError('This draw just changed. Refresh and try again.');
  return current.picking.plan;
}

/** The lowest slot without a winner (undone picks leave gaps that are filled first), or -1. */
function nextFreeSlot(plan, winners) {
  const taken = new Set(winners.map((w) => w.slotIndex));
  for (let i = 0; i < plan.length; i += 1) if (!taken.has(i)) return i;
  return -1;
}

const tierOf = (campaign, rank) => campaign.prizeTiers.find((t) => t.rank === rank);

function prizeOfSlot(campaign, plan, winners, slot) {
  if (slot < 0) return null;
  const rank = plan[slot];
  const tier = tierOf(campaign, rank);
  const total = plan.filter((r) => r === rank).length;
  const won = winners.filter((w) => w.rank === rank).length;
  return { rank, label: prizeLevelLabel(rank), prizeDescription: tier?.prizeDescription || '', prizeValue: tier?.prizeValue || 0, total, left: total - won };
}

const winnerView = (w, now) => ({
  _id: w._id,
  slotIndex: w.slotIndex,
  rank: w.rank,
  label: prizeLevelLabel(w.rank),
  prizeDescription: w.prizeDescription,
  prizeValue: w.prizeValue || 0,
  customerName: w.customerName,
  maskedPhone: maskedPhone(w.customerPhone),
  hasEmail: !!w.customerEmail,
  entryCode: w.entryCode,
  storeName: w.storeName,
  status: w.status,
  pickedAt: w.createdAt,
  undoUntil: w.undoUntil && new Date(w.undoUntil) > now ? w.undoUntil : null,
});

/** "98•••••210": enough for the owner to recognise the customer, not enough to copy the number. */
export function maskedPhone(phone) {
  const digits = String(phone || '');
  return digits.length >= 6 ? `${digits.slice(0, 2)}•••••${digits.slice(-3)}` : '';
}

/**
 * Completes a physical draw from its picked winners: ends the undo windows, completes the draw,
 * ends the campaign, marks every entry's result and messages the winners still waiting.
 */
async function completePicking(draw, campaign, { accountId = null, now }) {
  await LuckyDrawWinner.updateMany({ drawId: draw._id, undoUntil: { $gt: now } }, { $set: { undoUntil: now } });
  const winners = await LuckyDrawWinner.find({ drawId: draw._id, slotIndex: { $type: 'number' } }).lean();
  const entryCount = await LuckyDrawEntry.countDocuments({ drawId: draw._id });
  const tiers = sortedTiers(campaign.prizeTiers);

  const done = await LuckyDraw.findOneAndUpdate(
    { _id: draw._id, status: 'scheduled' },
    {
      $set: {
        status: 'completed',
        executedAt: now,
        triggeredBy: { source: 'picked', accountId },
        prizeTiersSnapshot: tiers,
        entryCount,
        winnerCount: winners.length,
        reveal: { revealedCount: tiers.length, startedAt: draw.picking?.startedAt || now, completedAt: now },
        audit: {
          algorithmVersion: 'owner-picked-slips',
          eligibleEntryCount: await LuckyDrawEntry.countDocuments({ drawId: draw._id, ...DRAWABLE_ENTRY_FILTER }),
          selectedWinnerCount: winners.length,
          prizeAllocation: tiers.map((t) => ({ rank: t.rank, prizeDescription: t.prizeDescription, quantity: t.quantity || 1, awarded: winners.filter((w) => w.rank === t.rank).length })),
          initiatedByAccountId: draw.picking?.startedByAccountId || accountId,
          completedAt: now,
        },
      },
    },
    { new: true },
  ).lean();
  if (!done) return null; // Someone else finished it a moment ago.

  await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'ended' } });
  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    drawId: draw._id,
    action: 'draw_completed',
    actorAccountId: accountId,
    details: { source: 'picked', winners: winners.length },
  });
  try {
    await markEntryResults(draw._id, winners.map((w) => w.entryId));
  } catch (error) {
    console.error('[LuckyDraw] could not mark entry results', error.message);
  }
  await notifyQuietly(draw._id, now);
  return done;
}

async function notifyQuietly(drawId, now) {
  try {
    return await notifyPendingWinners({ drawId, now });
  } catch (error) {
    console.error('[LuckyDraw] picked winner message pass failed', error.message);
    return { sent: 0, failed: 0 };
  }
}

/**
 * Housekeeping for a physical draw being picked: messages winners whose undo window has passed, and
 * completes the draw once every slot is filled and no pick can be undone any more.
 */
export async function settlePicking(draw, campaign, now = new Date()) {
  if (campaign.drawType !== 'physical' || draw.status !== 'scheduled' || !draw.picking?.plan?.length) return null;
  const winners = await pickedWinners(draw._id);
  if (!winners.length) return null;
  const undoOpen = winners.some((w) => w.undoUntil && new Date(w.undoUntil) > now);
  if (nextFreeSlot(draw.picking.plan, winners) === -1 && !undoOpen) {
    return completePicking(draw, campaign, { accountId: null, now });
  }
  await notifyQuietly(draw._id, now);
  return null;
}

/** The cron's pass over every physical draw part-way through picking. */
export async function settleAllPicking(now = new Date()) {
  const draws = await LuckyDraw.find({ status: 'scheduled', 'picking.plan.0': { $exists: true } }).limit(200).lean();
  let completed = 0;
  for (const draw of draws) {
    const campaign = await LuckyDrawCampaign.findById(draw.campaignId).lean();
    if (!campaign) continue;
    try {
      if (await settlePicking(draw, campaign, now)) completed += 1;
    } catch (error) {
      console.error('[LuckyDraw] could not settle picking', String(draw._id), error.message);
    }
  }
  return { completed };
}

/** Everything the pick screen shows. Also settles the draw (messages, completion) on the way. */
export async function getPickState(merchantId, drawId, { now = new Date() } = {}) {
  let { draw, campaign } = await assertDrawOwner(drawId, merchantId);
  if (campaign.drawType !== 'physical') throw new ConflictError('Only physical draws have their winners picked by hand');

  if (await settlePicking(draw, campaign, now)) ({ draw, campaign } = await assertDrawOwner(drawId, merchantId));

  const [winners, entryCount, customerCount] = await Promise.all([
    pickedWinners(draw._id),
    LuckyDrawEntry.countDocuments({ drawId: draw._id, ...DRAWABLE_ENTRY_FILTER }),
    drawableCustomers(draw._id),
  ]);
  const plan = draw.picking?.plan?.length ? draw.picking.plan : pickPlan(campaign.prizeTiers, customerCount);
  const completed = draw.status === 'completed';
  const slot = completed ? -1 : nextFreeSlot(plan, winners);
  const customersLeft = Math.max(0, customerCount - winners.length);

  return {
    campaign: { _id: campaign._id, name: campaign.name, drawType: campaign.drawType, endDate: campaign.endDate, status: campaign.status },
    draw: { _id: draw._id, status: draw.status, startedAt: draw.picking?.startedAt || null, executedAt: draw.executedAt || null },
    entriesOpen: now < new Date(campaign.endDate),
    completed,
    entryCount,
    customerCount,
    totalSlots: plan.length,
    prizeSlots: campaign.prizeTiers.reduce((sum, t) => sum + (t.quantity || 1), 0),
    filled: winners.length,
    // Smallest prize first, as they are drawn.
    prizes: sortedTiers(campaign.prizeTiers).reverse().map((t) => ({
      rank: t.rank,
      label: prizeLevelLabel(t.rank),
      prizeDescription: t.prizeDescription,
      prizeValue: t.prizeValue || 0,
      quantity: t.quantity || 1,
      toAward: plan.filter((r) => r === t.rank).length,
      won: winners.filter((w) => w.rank === t.rank).length,
    })),
    next: prizeOfSlot(campaign, plan, winners, slot),
    winners: winners.map((w) => winnerView(w, now)),
    // Finish is offered once every slot is filled, or nobody who entered is left without a prize.
    canFinish: !completed && winners.length > 0 && (slot === -1 || customersLeft === 0),
    undoWindowMs: PICK_UNDO_WINDOW_MS,
    // Customer SMS paused (lib/featureFlags.js): winners are told by email, if they gave one.
    messagesPaused: customerSmsPaused(),
  };
}

/**
 * Finds an entry by the ID on its slip: the full SX-2K26-482125, just its last six digits, or, for
 * older entries without an SX ID, the entry number the slip shows as "#12".
 */
async function findEntryByCode(draw, rawCode) {
  const typed = String(rawCode || '').trim();
  if (!typed) throw new ValidationError('Enter the entry ID from the slip');
  const digits = typed.replace(/\s/g, '');
  let entries;
  if (/^#\d{1,7}$/.test(digits)) {
    entries = await LuckyDrawEntry.find({ drawId: draw._id, entryNumber: Number(digits.slice(1)) }).limit(1).lean();
  } else if (/^\d{6}$/.test(digits)) {
    entries = await LuckyDrawEntry.find({ drawId: draw._id, entryCode: { $regex: `-${digits}$` } }).limit(3).lean();
    if (entries.length > 1) throw new ValidationError('More than one entry ends with these digits. Type the full ID from the slip.');
  } else {
    const code = normalizeClaimCode(typed);
    entries = await LuckyDrawEntry.find({ drawId: draw._id, entryCode: code }).limit(1).lean();
  }
  if (!entries.length) throw new NotFoundError(NOT_FOUND);
  return entries[0];
}

/** Why this entry can't win, or null: disqualified / unverified, or the customer already won a prize. */
async function blockerFor(draw, entry) {
  if (['disqualified', 'pending_verification'].includes(entry.status)) {
    return { kind: 'not_eligible', message: `This entry ${entry.status === 'disqualified' ? 'was disqualified' : 'is not verified'}, so it can't win. Put the slip aside and draw another.` };
  }
  const won = await LuckyDrawWinner.findOne({ drawId: draw._id, customerPhone: entry.customerPhone, supersededAt: null }).lean();
  if (won) {
    return {
      kind: 'already_won',
      message: `${entry.customerName} has already won the ${prizeLevelLabel(won.rank)}. A customer can win only one prize. Put the slip aside and draw another.`,
      prize: { rank: won.rank, label: prizeLevelLabel(won.rank), prizeDescription: won.prizeDescription },
    };
  }
  return null;
}

/** What the slip shows: the SX ID, or "#12" for older entries without one. */
const slipLabel = (entry) => entry.entryCode || `#${entry.entryNumber}`;

const entryCard = (entry, campaign) => ({
  _id: entry._id,
  entryCode: slipLabel(entry),
  customerName: entry.customerName,
  maskedPhone: maskedPhone(entry.customerPhone),
  storeName: (campaign.assignedStores || []).find((s) => String(s.storeId) === String(entry.storeId))?.storeName || null,
  billAmount: entry.billAmount ?? null,
  enteredAt: entry.createdAt,
});

/** What the owner sees after typing a slip's ID, before marking the winner. */
export async function lookupSlip(merchantId, drawId, code, { now = new Date() } = {}) {
  const { draw, campaign } = await openPhysicalDraw(merchantId, drawId, now);
  const entry = await findEntryByCode(draw, code);
  const winners = await pickedWinners(draw._id);
  const plan = draw.picking?.plan?.length ? draw.picking.plan : pickPlan(campaign.prizeTiers, await drawableCustomers(draw._id));
  return { entry: entryCard(entry, campaign), blocked: await blockerFor(draw, entry), next: prizeOfSlot(campaign, plan, winners, nextFreeSlot(plan, winners)) };
}

/**
 * Marks the customer on this slip as the winner of the next prize. The server decides which prize:
 * the lowest open slot of the plan, so the smallest prizes are given first.
 */
export async function pickWinner(merchantId, drawId, code, { accountId = null, now = new Date() } = {}) {
  const { draw, campaign } = await openPhysicalDraw(merchantId, drawId, now);
  const entry = await findEntryByCode(draw, code);
  const blocked = await blockerFor(draw, entry);
  if (blocked) throw new ConflictError(blocked.message);

  const plan = await ensurePlan(draw, campaign, accountId, now);
  const storeName = (campaign.assignedStores || []).find((s) => String(s.storeId) === String(entry.storeId))?.storeName || null;

  let winner = null;
  // A second tab can take the same slot a moment earlier: then the next free slot is tried.
  for (let attempt = 0; attempt < 3 && !winner; attempt += 1) {
    const slot = nextFreeSlot(plan, await pickedWinners(draw._id));
    if (slot === -1) throw new ConflictError('Every prize already has a winner. Press Finish draw.');
    const tier = tierOf(campaign, plan[slot]);
    const [claimCode] = await uniqueClaimCodes(1, { now });
    try {
      winner = await LuckyDrawWinner.create({
        drawId: draw._id,
        campaignId: campaign._id,
        merchantId: campaign.merchantId,
        rank: tier.rank,
        slotIndex: slot,
        undoUntil: new Date(now.getTime() + PICK_UNDO_WINDOW_MS),
        entryId: entry._id,
        customerName: entry.customerName,
        customerPhone: entry.customerPhone,
        customerEmail: entry.customerEmail || null,
        prizeDescription: tier.prizeDescription,
        prizeValue: tier.prizeValue || 0,
        claimCode,
        expiresAt: new Date(now.getTime() + CLAIM_EXPIRY_DAYS * DAY_MS),
        entryCode: slipLabel(entry),
        storeId: entry.storeId || null,
        storeName,
        workflowStatus: 'selected',
        workflowHistory: [{ status: 'selected', note: 'Picked from the slips in the shop', at: now, byAccountId: accountId }],
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const key = Object.keys(error.keyPattern || {});
      if (key.includes('customerPhone')) throw new ConflictError(`${entry.customerName} has already won a prize. A customer can win only one prize.`);
      if (!key.includes('slotIndex')) throw error;
    }
  }
  if (!winner) throw new ConflictError('Someone else is picking winners for this draw right now. Refresh and try again.');

  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    drawId: draw._id,
    action: 'winner_picked',
    actorAccountId: accountId,
    targetId: winner._id,
    details: { rank: winner.rank, slotIndex: winner.slotIndex, entryCode: winner.entryCode },
  });

  // Winners picked earlier whose undo window has passed get their message now.
  await notifyQuietly(draw._id, now);
  return { winner: winnerView(winner.toObject(), now), state: await getPickState(merchantId, drawId, { now }) };
}

/** Takes back a pick within its undo window. Nothing has been sent to that customer yet. */
export async function undoPick(merchantId, drawId, winnerId, { accountId = null, now = new Date() } = {}) {
  requireObjectId(winnerId, 'Winner not found');
  const { draw, campaign } = await assertDrawOwner(drawId, merchantId);
  if (campaign.drawType !== 'physical' || draw.status !== 'scheduled') throw new ConflictError('This pick can no longer be undone');

  const removed = await LuckyDrawWinner.findOneAndDelete({
    _id: winnerId,
    drawId: draw._id,
    slotIndex: { $type: 'number' },
    status: 'pending',
    undoUntil: { $gt: now },
    notifyLockUntil: null,
  }).lean();
  if (!removed) {
    const exists = await LuckyDrawWinner.exists({ _id: winnerId, drawId: draw._id });
    if (!exists) throw new NotFoundError('Winner not found');
    throw new ConflictError(`The ${Math.round(PICK_UNDO_WINDOW_MS / 1000)}-second undo time is over, so this winner stays.`);
  }

  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    drawId: draw._id,
    action: 'winner_pick_undone',
    actorAccountId: accountId,
    targetId: removed._id,
    details: { rank: removed.rank, slotIndex: removed.slotIndex, entryCode: removed.entryCode, customerName: removed.customerName },
  });
  return { undone: winnerView(removed, now), state: await getPickState(merchantId, drawId, { now }) };
}

/** Ends a pick's undo window now, so the winner is messaged straight away. */
export async function sendPickNow(merchantId, drawId, winnerId, { now = new Date() } = {}) {
  requireObjectId(winnerId, 'Winner not found');
  const { draw } = await openPhysicalDraw(merchantId, drawId, now);
  const updated = await LuckyDrawWinner.updateOne({ _id: winnerId, drawId: draw._id, slotIndex: { $type: 'number' }, undoUntil: { $gt: now } }, { $set: { undoUntil: now } });
  if (!updated.matchedCount && !(await LuckyDrawWinner.exists({ _id: winnerId, drawId: draw._id }))) throw new NotFoundError('Winner not found');
  await notifyQuietly(draw._id, now);
  return { state: await getPickState(merchantId, drawId, { now }) };
}

/**
 * Finishes the draw. Allowed once every prize has a winner, or (with fewer customers than prizes)
 * once nobody who entered is left without a prize. Unfilled prizes are not given out.
 */
export async function finishPicking(merchantId, drawId, { accountId = null, now = new Date() } = {}) {
  const { draw, campaign } = await openPhysicalDraw(merchantId, drawId, now);
  const state = await getPickState(merchantId, drawId, { now });
  if (state.completed) return state;
  if (!state.filled) throw new ConflictError('Pick at least one winner first');
  if (!state.canFinish) {
    throw new ConflictError(`${plural(state.totalSlots - state.filled, 'prize')} still ${state.totalSlots - state.filled === 1 ? 'needs' : 'need'} a winner. Keep drawing slips.`);
  }
  const fresh = await LuckyDraw.findById(draw._id).lean();
  await completePicking(fresh, campaign, { accountId, now });
  return getPickState(merchantId, drawId, { now });
}
