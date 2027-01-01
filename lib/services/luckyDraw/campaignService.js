import Store from '@/models/storeModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawRedrawRequest from '@/models/luckyDrawRedrawRequestModel';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import LuckyDrawQrCode from '@/models/luckyDrawQrCodeModel';
import { checkPlanAccess } from '@/lib/subscriptionAccessGuard';
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { CUSTOMER_FIELD_MODES, DRAW_TYPES, ENTRY_RULES, MAX_BANNER_IMAGE_BYTES, MAX_TOTAL_WINNERS } from '@/lib/luckyDraw/constants';
import { normalizePrizeLevels, validatePrizeLevels } from '@/lib/luckyDraw/prizeCategories';
import { storeHasLocation, storeProblem } from '@/lib/luckyDraw/storeRules';
import { anotherDrawActive, otherActiveDraws, pauseDraws, reactivateDraws, withActiveSlot } from './activeSlotService';
import { entryAllowance } from './entryCredits';
import { ensureOpenDraw } from './openDraw';
import { settlePicking } from './pickService';
import { recordAudit } from './auditService';
import { customerSmsPaused } from './notifier';

const TRANSITIONS = { draft: ['active'], paused: ['active'], active: ['paused'] };

/**
 * Whether this retailer may create and start Lucky Draws. With the add-on that is everyone who activated
 * it, also with no entries left; retailers without an entry limit go by their plan, as before the add-on.
 * Returns their plan when its limits apply, and `noEntries` when customers can't enter yet.
 */
async function assertCanRunDraws(merchantId, now = new Date()) {
  const allowance = await entryAllowance(merchantId, now);
  if (!allowance.counted) return { plan: await assertPlanAllows(merchantId), noEntries: false };
  if (!allowance.activated) throw Object.assign(new AuthorizationError('Activate the Lucky Draw add-on first.'), { code: 'ADDON_REQUIRED' });
  return { plan: null, noEntries: allowance.left < 1 };
}

async function assertPlanAllows(merchantId) {
  const access = await checkPlanAccess({ ownerType: 'merchant', ownerId: merchantId }, 'canUseLuckyDraw');
  if (access.allowed) return access.plan;

  // No linked plan: go by planType, as the rest of the app does (resolvePlan in
  // subscriptionValidationService). Lucky Draw is a Smart feature; no plan means no campaign cap.
  if (access.subscription && !access.plan) {
    if (access.subscription.planType === 'SMART') return null;
    throw new AuthorizationError('Lucky Draw is not available on your plan');
  }
  throw new AuthorizationError(access.reason || 'Lucky Draw is not available on your plan');
}


function parseDates(input) {
  const startDate = new Date(input.startDate);
  const endDate = new Date(input.endDate);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new ValidationError('Enter valid start and end dates');
  }
  if (endDate <= startDate) throw new ValidationError('End date must be after start date');

  // Winners are revealed when entries close unless the owner picks a later reveal date.
  const revealDate = input.revealDate ? new Date(input.revealDate) : new Date(endDate);
  if (Number.isNaN(revealDate.getTime())) throw new ValidationError('Enter a valid reveal date');
  if (revealDate < endDate) throw new ValidationError('The reveal date must be on or after the date entries close');

  return { startDate, endDate, revealDate };
}

const snapshotOf = (s) => ({
  storeId: s._id,
  storeName: s.store_name,
  storeCode: s.store_code,
  address: s.address,
  city: s.city,
  state: s.state,
  pincode: s.pincode,
  latitude: storeHasLocation(s) ? s.latitude : null,
  longitude: storeHasLocation(s) ? s.longitude : null,
  status: 'active',
});

/**
 * The participating stores, as the snapshot a draw keeps. `storeIds` picks some of the merchant's
 * active stores (unknown, inactive or another merchant's ids are refused); null means all of them.
 * Throws when the chosen stores cannot run this draw type.
 */
async function storeSnapshots(merchantId, drawType, storeIds = null, { requireLocation = false } = {}) {
  const all = await Store.find({ merchant_id: merchantId, status: 'active' }).sort({ store_name: 1 }).lean();
  let chosen = all;
  if (storeIds !== null) {
    if (!Array.isArray(storeIds) || storeIds.length === 0) throw new ValidationError('Choose at least one participating store');
    const wanted = new Set(storeIds.map(String));
    chosen = all.filter((s) => wanted.has(String(s._id)));
    if (chosen.length !== wanted.size) throw new ValidationError('One of the chosen stores is not an active store of yours');
  }
  const problem = storeProblem(drawType, chosen, { requireLocation });
  if (problem) throw new ValidationError(problem);
  return chosen.map(snapshotOf);
}

const BANNER_PATTERN = /^data:image\/(jpeg|png|webp);base64,/;

function parseBanner(value) {
  if (value === null || value === '' || value === undefined) return null;
  if (typeof value !== 'string' || !BANNER_PATTERN.test(value)) throw new ValidationError('The banner must be a JPEG, PNG or WebP picture');
  // base64 is 4 characters per 3 bytes.
  if (((value.length - value.indexOf(',') - 1) * 3) / 4 > MAX_BANNER_IMAGE_BYTES) {
    throw new ValidationError('The banner picture is too large. Use a smaller one.');
  }
  return value;
}

function parseName(value) {
  const name = String(value || '').trim();
  if (name.length < 3) throw new ValidationError('Give the Lucky Draw a name of at least 3 characters');
  return name;
}

function parseDescription(value) {
  const description = String(value ?? '').trim();
  if (description.length > 1000) throw new ValidationError('Keep the description under 1,000 characters');
  return description;
}

function parsePrizes(value) {
  const prizes = Array.isArray(value) ? value : [];
  const prizeError = validatePrizeLevels(prizes);
  if (prizeError) throw new ValidationError(prizeError);
  return normalizePrizeLevels(prizes);
}

/** Entry rule, optional GPS check and optional customer fields; anything left out keeps the model default. */
function parseEntrySettings(input) {
  const settings = {};
  if (input.entryRule !== undefined) {
    if (!ENTRY_RULES.includes(input.entryRule)) throw new ValidationError('Choose one entry per customer or one entry per bill');
    settings.entryRule = input.entryRule;
  }
  if (input.requireLocation !== undefined) settings.requireLocation = input.requireLocation === true;
  if (input.customerFields !== undefined) {
    const fields = input.customerFields || {};
    for (const key of ['gender', 'dateOfBirth']) {
      if (fields[key] !== undefined && !CUSTOMER_FIELD_MODES.includes(fields[key])) {
        throw new ValidationError('Customer fields can be off, optional or required');
      }
    }
    settings.customerFields = { gender: fields.gender || 'off', dateOfBirth: fields.dateOfBirth || 'off' };
  }
  return settings;
}

export const MAX_ENTRY_TARGET = 10000000;

/** The optional entry goal: null (none) or a whole number from 1 to 1 crore. */
function parseEntryTarget(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!Number.isInteger(value) || value < 1 || value > MAX_ENTRY_TARGET) {
    throw new ValidationError('Enter the entry target as a whole number, or leave it empty');
  }
  return value;
}

function parseMinBill(value) {
  if (!Number.isInteger(value) || value < 0) throw new ValidationError('Enter the minimum bill amount in whole rupees');
  return value;
}

/** Everything a draft holds, checked. Shared by create and draft edits. */
async function parseDraftInput(merchantId, input) {
  const drawType = input.drawType;
  if (!DRAW_TYPES.includes(drawType)) throw new ValidationError('Choose how the draw runs: physical, live online or digital');
  return {
    ...parseEntrySettings(input),
    name: parseName(input.name),
    description: parseDescription(input.description),
    bannerUrl: parseBanner(input.bannerUrl),
    drawType,
    ...parseDates(input),
    minBillAmount: parseMinBill(input.minBillAmount),
    entryTarget: parseEntryTarget(input.entryTarget),
    prizeTiers: parsePrizes(input.prizes),
    // No storeIds (or allStores) means every active store, including ones added before publishing.
    allStores: input.allStores === true || input.storeIds == null,
    assignedStores: await storeSnapshots(merchantId, drawType, input.allStores === true ? null : input.storeIds ?? null, { requireLocation: input.requireLocation === true }),
  };
}

export async function createCampaign(merchantId, input) {
  await assertCanRunDraws(merchantId);
  const fields = await parseDraftInput(merchantId, input);
  const created = await LuckyDrawCampaign.create({ ...fields, merchantId, status: 'draft' });
  return created.toObject();
}

async function loadOwned(merchantId, campaignId) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findOne({ _id: campaignId, merchantId });
  if (!campaign) throw new NotFoundError('Lucky Draw not found');
  return campaign;
}

/** Throws unless the campaign's draw has not run (or started its live reveal) yet. */
async function assertDrawNotRun(campaign) {
  const ran = await LuckyDraw.exists({ campaignId: campaign._id, status: { $in: ['running', 'completed'] } });
  const revealing = await LuckyDraw.exists({ campaignId: campaign._id, 'reveal.startedAt': { $exists: true } });
  if (ran || revealing) throw new ConflictError('The draw has already run, so this Lucky Draw is locked');
}

// What can still change once a draw is published. The draw type, entry rule, stores and minimum
// bill are fixed (customers entered under them); dates move through Extend dates. The entry target
// is only the owner's goal, so it can change any time.
const LIVE_EDITABLE = ['name', 'description', 'bannerUrl', 'prizes', 'requireLocation', 'customerFields', 'entryTarget'];

/**
 * Edits a Lucky Draw. A draft can change anything. A published draw (active or paused) whose draw
 * has not run can change its name, description, banner, prizes, GPS check and optional customer
 * fields; other keys are refused. Ended and cancelled draws are locked.
 */
export async function updateCampaign(merchantId, campaignId, input) {
  const campaign = await loadOwned(merchantId, campaignId);
  if (campaign.status === 'suspended') throw new ConflictError('This Lucky Draw is suspended by ScratchX. Contact support.');
  if (campaign.status === 'ended' || campaign.status === 'cancelled') {
    throw new ConflictError(`This Lucky Draw is ${campaign.status === 'ended' ? 'finished' : 'cancelled'}, so it can no longer change`);
  }

  if (campaign.status === 'draft') {
    campaign.set(await parseDraftInput(merchantId, input));
  } else {
    await assertDrawNotRun(campaign);
    const locked = Object.keys(input).filter((key) => !LIVE_EDITABLE.includes(key));
    if (locked.length) {
      throw new ValidationError(`These can't change after publishing: ${locked.join(', ')}. Use Extend dates to move the dates.`);
    }
    if ('name' in input) campaign.name = parseName(input.name);
    if ('description' in input) campaign.description = parseDescription(input.description);
    if ('bannerUrl' in input) campaign.bannerUrl = parseBanner(input.bannerUrl);
    if ('prizes' in input) campaign.prizeTiers = parsePrizes(input.prizes);
    if ('entryTarget' in input) campaign.entryTarget = parseEntryTarget(input.entryTarget);
    const settings = parseEntrySettings({ requireLocation: input.requireLocation, customerFields: input.customerFields });
    if ('requireLocation' in input) campaign.requireLocation = settings.requireLocation;
    if ('customerFields' in input) campaign.customerFields = settings.customerFields;
  }
  await campaign.save();
  return campaign.toObject();
}

/**
 * Stops a Lucky Draw before its draw runs. Entries are kept (never drawn) and the open draw is
 * closed. A finished draw cannot be cancelled.
 */
export async function cancelCampaign(merchantId, campaignId, { reason = '', now = new Date() } = {}) {
  const campaign = await loadOwned(merchantId, campaignId);
  if (!['draft', 'active', 'paused'].includes(campaign.status)) {
    throw new ConflictError(`A Lucky Draw that is ${campaign.status} cannot be cancelled`);
  }
  await assertDrawNotRun(campaign);
  const text = String(reason || '').trim();
  if (text.length > 300) throw new ValidationError('Keep the reason under 300 characters');

  const updated = await LuckyDrawCampaign.findOneAndUpdate(
    { _id: campaign._id, status: campaign.status },
    { $set: { status: 'cancelled', cancelledAt: now, cancelReason: text || null } },
    { new: true },
  ).lean();
  if (!updated) throw new ConflictError('This Lucky Draw just changed. Refresh and try again.');
  await LuckyDraw.updateMany({ campaignId: campaign._id, status: 'scheduled' }, { $set: { status: 'cancelled' } });
  await recordAudit({ campaignId: campaign._id, merchantId: campaign.merchantId, action: 'campaign_cancelled', actorAccountId: merchantId, actorRole: 'Merchant', reason: text });
  return updated;
}

/**
 * Why a Lucky Draw cannot be deleted, or null when it can. Only draws with nothing to lose can go:
 * drafts, and draws nobody has entered whose draw has not run. Anything with entries or winners is
 * kept for the record (cancel it instead).
 */
export function deleteBlocker(campaign, { entryCount = 0, drawRan = false } = {}) {
  if (campaign.status === 'draft') return null;
  if (campaign.status === 'suspended') return 'This Lucky Draw is suspended by ScratchX. Contact support.';
  if (campaign.status === 'ended' || drawRan) return 'This Lucky Draw has finished, so it is kept for your records.';
  if (entryCount > 0) return 'Customers have already entered this Lucky Draw, so it can’t be deleted. Cancel it instead.';
  return null;
}

/** Permanently deletes a Lucky Draw that has no entries and has not been drawn (see deleteBlocker). */
export async function deleteCampaign(merchantId, campaignId, { account = null } = {}) {
  const campaign = await loadOwned(merchantId, campaignId);
  const [entryCount, drawRan] = await Promise.all([
    LuckyDrawEntry.countDocuments({ campaignId: campaign._id }),
    LuckyDraw.exists({ campaignId: campaign._id, $or: [{ status: { $in: ['running', 'completed'] } }, { 'reveal.startedAt': { $exists: true } }] }),
  ]);
  const blocker = deleteBlocker(campaign, { entryCount, drawRan: !!drawRan });
  if (blocker) throw new ConflictError(blocker);

  // Matching on the status read above stops a delete racing a publish or a first entry's draw.
  const removed = await LuckyDrawCampaign.findOneAndDelete({ _id: campaign._id, merchantId, status: campaign.status }).lean();
  if (!removed) throw new ConflictError('This Lucky Draw just changed. Refresh and try again.');
  // An entry that slipped in at the same moment means it should not have gone: put it back.
  if (await LuckyDrawEntry.exists({ campaignId: campaign._id })) {
    await LuckyDrawCampaign.create(removed);
    throw new ConflictError('Customers have already entered this Lucky Draw, so it can’t be deleted. Cancel it instead.');
  }
  await Promise.all([
    LuckyDraw.deleteMany({ campaignId: campaign._id }),
    LuckyDrawOtp.deleteMany({ campaignId: campaign._id }),
    LuckyDrawQrCode.deleteMany({ campaignId: campaign._id }),
  ]);
  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    action: 'campaign_deleted',
    actorAccountId: account?._id || merchantId,
    actorRole: account?.role || 'Merchant',
    details: { name: campaign.name, status: campaign.status },
  });
  return { deleted: true, _id: String(campaign._id) };
}

/**
 * Starts, resumes or pauses a Lucky Draw. Only one can be active at a time (activeSlotService): with
 * another one active this refuses with ANOTHER_DRAW_ACTIVE, unless `pauseCurrent` asks to pause that
 * one and start this one instead. Everything about this draw is checked before the other is touched.
 * A draw may start with no add-on entries left: the answer then has `noEntries: true`, to warn the owner.
 */
export async function setCampaignStatus(merchantId, campaignId, nextStatus, now = new Date(), { pauseCurrent = false } = {}) {
  let noEntries = false;
  const campaign = await loadOwned(merchantId, campaignId);

  if (!(TRANSITIONS[campaign.status] || []).includes(nextStatus)) {
    throw new ConflictError(`A Lucky Draw that is ${campaign.status} cannot become ${nextStatus}`);
  }

  if (nextStatus === 'active') {
    const allowed = await assertCanRunDraws(merchantId, now);
    const { plan } = allowed;
    noEntries = allowed.noEntries;
    if (campaign.endDate <= now) throw new ValidationError('The end date has already passed');
    if (!campaign.prizeTiers?.length) throw new ValidationError('Add at least one prize before publishing');

    // Any plan with Lucky Draws allows one active at a time, whatever higher number it carries.
    if (plan?.limits?.maxLuckyDrawCampaigns === 0) throw new ConflictError('Your plan does not include active Lucky Draws.');
    const others = await otherActiveDraws(merchantId, campaign._id, now);
    if (others.length && !pauseCurrent) throw anotherDrawActive(others[0], others.length - 1);

    // Publishing refreshes the stores: every active store for an all-stores draw, otherwise the
    // chosen ones (a store closed since the draft was saved is dropped).
    if (campaign.status === 'draft' && campaign.allStores !== false) {
      campaign.assignedStores = await storeSnapshots(merchantId, campaign.drawType, null, { requireLocation: campaign.requireLocation === true });
    } else if (campaign.status === 'draft') {
      const chosen = campaign.assignedStores.map((s) => String(s.storeId));
      const active = await Store.find({ _id: { $in: chosen }, merchant_id: merchantId, status: 'active' }).select('_id').lean();
      if (active.length === 0) throw new ValidationError('None of the chosen stores is active any more. Edit the draft to choose stores.');
      campaign.assignedStores = await storeSnapshots(merchantId, campaign.drawType, active.map((s) => String(s._id)), { requireLocation: campaign.requireLocation === true });
    }

    const before = campaign.status;
    const paused = await pauseDraws(others);
    try {
      await withActiveSlot({ merchantId, campaignId: campaign._id, now }, (slot) => campaign.set({ status: 'active', ...slot }).save());
      try {
        await ensureOpenDraw(campaign.toObject(), now);
      } catch (error) {
        await LuckyDrawCampaign.updateOne({ _id: campaign._id, status: 'active' }, { $set: { status: before }, $unset: { activeSlot: 1 } });
        throw error;
      }
    } catch (error) {
      await reactivateDraws(merchantId, paused, now);
      throw error;
    }

    const by = { merchantId: campaign.merchantId, actorAccountId: merchantId, actorRole: 'Merchant' };
    for (const other of paused) await recordAudit({ ...by, campaignId: other._id, action: 'campaign_paused', details: { startedInstead: campaign.name } });
    await recordAudit({ ...by, campaignId: campaign._id, action: before === 'draft' ? 'campaign_published' : 'campaign_resumed' });
  } else {
    campaign.status = nextStatus;
    await campaign.save();
    await recordAudit({ campaignId: campaign._id, merchantId: campaign.merchantId, action: 'campaign_paused', actorAccountId: merchantId, actorRole: 'Merchant' });
  }

  return noEntries ? { ...campaign.toObject(), noEntries } : campaign.toObject();
}

export async function listCampaigns(merchantId) {
  // Prize pictures can be up to 200 KB each; the list never shows them, so they are left out.
  const campaigns = await LuckyDrawCampaign.find({ merchantId }).select('-prizeTiers.imageUrl -bannerUrl').sort({ createdAt: -1 }).lean();
  const ids = campaigns.map((c) => c._id);
  const [draws, revealing] = await Promise.all([
    LuckyDraw.find({ campaignId: { $in: ids }, status: 'scheduled' }).lean(),
    // A live reveal the owner has started but not finished.
    LuckyDraw.distinct('campaignId', {
      campaignId: { $in: ids },
      status: 'completed',
      'reveal.startedAt': { $exists: true },
      'reveal.completedAt': { $exists: false },
    }),
  ]);
  const nextByCampaign = new Map(draws.map((d) => [String(d.campaignId), d.drawDate]));
  const ranIds = new Set(
    (
      await LuckyDraw.distinct('campaignId', {
        campaignId: { $in: ids },
        $or: [{ status: { $in: ['running', 'completed'] } }, { 'reveal.startedAt': { $exists: true } }],
      })
    ).map(String),
  );
  const revealingIds = new Set(revealing.map(String));

  const [entryRows, winnerRows] = await Promise.all([
    // Every entry the lucky draw received, so a finished draw still shows how many took part.
    LuckyDrawEntry.aggregate([
      { $match: { campaignId: { $in: ids } } },
      {
        $group: {
          _id: '$campaignId',
          count: { $sum: 1 },
          // Entries saved before statuses existed have none and count as eligible.
          ineligible: { $sum: { $cond: [{ $in: ['$status', ['disqualified', 'pending_verification']] }, 1, 0] } },
        },
      },
    ]),
    LuckyDrawWinner.aggregate([
      { $match: { campaignId: { $in: ids }, hiddenUntilReveal: { $ne: true }, supersededAt: null } },
      {
        $group: {
          _id: '$campaignId',
          winners: { $sum: 1 },
          unclaimed: { $sum: { $cond: [{ $in: ['$status', ['pending', 'notified', 'claimed']] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const entries = new Map(entryRows.map((r) => [String(r._id), r]));
  const winnerStats = new Map(winnerRows.map((r) => [String(r._id), r]));

  return campaigns.map((c) => {
    const e = entries.get(String(c._id));
    const w = winnerStats.get(String(c._id));
    return {
      ...c,
      bannerUrl: undefined,
      nextDrawDate: nextByCampaign.get(String(c._id)) || null,
      entryCount: e?.count || 0,
      eligibleCount: (e?.count || 0) - (e?.ineligible || 0),
      winnerCount: w?.winners || 0,
      unclaimedCount: w?.unclaimed || 0,
      storeCount: (c.assignedStores || []).filter((s) => s.status === 'active').length,
      // Whether the list can offer Delete (the server checks again when asked).
      canDelete: !deleteBlocker(c, { entryCount: e?.count || 0, drawRan: ranIds.has(String(c._id)) }),
      prizeCount: (c.prizeTiers || []).reduce((sum, p) => sum + (p.quantity || 1), 0),
      revealInProgress: revealingIds.has(String(c._id)),
    };
  });
}

export async function getCampaignDetail(merchantId, campaignId, now = new Date()) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findOne({ _id: campaignId, merchantId }).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');

  let scheduled = await LuckyDraw.findOne({ campaignId, status: 'scheduled' }).lean();
  // A physical draw part-way through picking: message winners whose undo time is over, and finish
  // the draw if every prize is picked.
  if (scheduled?.picking?.plan?.length && (await settlePicking(scheduled, campaign, now))) {
    scheduled = null;
    Object.assign(campaign, await LuckyDrawCampaign.findById(campaign._id).select('status').lean());
  }
  let openDraw = null;
  if (scheduled) {
    const [entryCount, phones] = await Promise.all([
      LuckyDrawEntry.countDocuments({ drawId: scheduled._id }),
      LuckyDrawEntry.distinct('customerPhone', { drawId: scheduled._id }),
    ]);
    openDraw = { ...scheduled, entryCount, customerCount: phones.length, isDue: new Date(scheduled.drawDate) <= now };
  }

  const [pastDraws, winners] = await Promise.all([
    LuckyDraw.find({ campaignId, status: 'completed' }).sort({ executedAt: -1 }).limit(20).lean(),
    // During a live reveal the owner sees each winner as it is revealed, like everyone else.
    LuckyDrawWinner.find({ campaignId, hiddenUntilReveal: { $ne: true } }).sort({ rank: 1, createdAt: 1 }).limit(MAX_TOTAL_WINNERS).lean(),
  ]);

  // Winners saved before entry ids and stores were copied onto them: fill both in from their entries.
  const missing = winners.filter((w) => !w.entryCode || !w.storeName);
  if (missing.length) {
    const storeNames = new Map(campaign.assignedStores.map((s) => [String(s.storeId), s.storeName]));
    const entryRows = await LuckyDrawEntry.find({ _id: { $in: missing.map((w) => w.entryId) } }).select('entryCode entryNumber storeId').lean();
    const byId = new Map(entryRows.map((e) => [String(e._id), e]));
    for (const w of missing) {
      const entry = byId.get(String(w.entryId));
      w.entryCode = w.entryCode || entry?.entryCode || (entry?.entryNumber ? `#${entry.entryNumber}` : null);
      w.storeName = w.storeName || storeNames.get(String(entry?.storeId)) || null;
    }
  }
  for (const w of winners) {
    w.workflowStatus = w.workflowStatus || 'selected';
    // Prize link (needed for draws picked from slips; other winners get one by email): what the store needs to know, never the hashes.
    w.needsCustomerClaim = typeof w.slotIndex === 'number';
    w.linkSent = !!w.claimLinkHash;
    w.phoneLocked = !!w.claimDeviceHash;
    delete w.claimLinkHash;
    delete w.claimDeviceHash;
    delete w.notifyLockUntil;
  }

  // How many people took part in the latest finished draw, for the stats once the draw has run.
  if (pastDraws[0]) {
    pastDraws[0].customerCount = (await LuckyDrawEntry.distinct('customerPhone', { drawId: pastDraws[0]._id })).length;
  }

  const redrawRequests = winners.length ? await LuckyDrawRedrawRequest.find({ campaignId: campaign._id }).sort({ createdAt: -1 }).lean() : [];
  const entryTotal = await LuckyDrawEntry.countDocuments({ campaignId: campaign._id });
  const drawRan = pastDraws.length > 0 || !!openDraw?.reveal?.startedAt;
  return { campaign, openDraw, pastDraws, winners, redrawRequests, messagesPaused: customerSmsPaused(), canDelete: !deleteBlocker(campaign, { entryCount: entryTotal, drawRan }) };
}

/** A merchant's own campaign (lean). Others' campaigns look like they do not exist. */
export async function getOwnedCampaign(merchantId, campaignId) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findOne({ _id: campaignId, merchantId }).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');
  return campaign;
}

const IST_DAY = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } };

/**
 * The Reports tab: entry counts by status, store, day and how customers were verified, plus
 * marketing opt-ins and where each winner is in the follow-up.
 */
export async function getCampaignReport(merchantId, campaignId) {
  const campaign = await getOwnedCampaign(merchantId, campaignId);
  const match = { $match: { campaignId: campaign._id } };
  const [[totals], byStore, byDay, byMode, byWorkflow] = await Promise.all([
    LuckyDrawEntry.aggregate([
      match,
      {
        $group: {
          _id: null,
          entries: { $sum: 1 },
          customers: { $addToSet: '$customerPhone' },
          disqualified: { $sum: { $cond: [{ $eq: ['$status', 'disqualified'] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $eq: ['$status', 'pending_verification'] }, 1, 0] } },
          mobileVerified: { $sum: { $cond: [{ $or: ['$mobileVerified', '$emailVerified'] }, 1, 0] } },
          marketingOptIn: { $sum: { $cond: ['$consents.marketing.accepted', 1, 0] } },
          withEmail: { $sum: { $cond: [{ $gt: ['$customerEmail', null] }, 1, 0] } },
        },
      },
    ]),
    LuckyDrawEntry.aggregate([match, { $group: { _id: '$storeId', entries: { $sum: 1 } } }, { $sort: { entries: -1 } }]),
    LuckyDrawEntry.aggregate([match, { $group: { _id: IST_DAY, entries: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    LuckyDrawEntry.aggregate([match, { $group: { _id: { $ifNull: ['$verificationMode', { $cond: [{ $eq: ['$source', 'staff'] }, 'staff_entry', 'legacy'] }] }, entries: { $sum: 1 } } }]),
    LuckyDrawWinner.aggregate([
      { $match: { campaignId: campaign._id, hiddenUntilReveal: { $ne: true }, supersededAt: null } },
      { $group: { _id: { $ifNull: ['$workflowStatus', 'selected'] }, winners: { $sum: 1 } } },
    ]),
  ]);
  const storeNames = new Map(campaign.assignedStores.map((s) => [String(s.storeId), s.storeName]));
  const entries = totals?.entries || 0;
  const ineligible = (totals?.disqualified || 0) + (totals?.pending || 0);
  return {
    totals: {
      entries,
      customers: totals?.customers?.length || 0,
      eligible: entries - ineligible,
      disqualified: totals?.disqualified || 0,
      mobileVerified: totals?.mobileVerified || 0,
      marketingOptIn: totals?.marketingOptIn || 0,
      withEmail: totals?.withEmail || 0,
      winners: byWorkflow.reduce((sum, r) => sum + r.winners, 0),
    },
    byStore: byStore.map((r) => ({ storeId: String(r._id), storeName: storeNames.get(String(r._id)) || 'Store', entries: r.entries })),
    byDay: byDay.map((r) => ({ day: r._id, entries: r.entries })),
    byVerification: Object.fromEntries(byMode.map((r) => [r._id, r.entries])),
    winnersByStatus: Object.fromEntries(byWorkflow.map((r) => [r._id, r.winners])),
  };
}
