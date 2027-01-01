// Rules for the create wizard. Pure and client-safe; the API repeats the same checks (campaignService).
import { DRAW_TYPES, MAX_PRIZE_CATEGORIES, MAX_TOTAL_WINNERS, REQUIRED_PRIZE_LEVELS } from './constants';
import { istInputToIso, toISTInputValue } from './clientApi';
import { formatNumber, parseAmount } from './calculator';
import { storeProblem } from './storeRules';
import { prizeLevelLabel } from './display';

export const blankLevel = (withQuantity) =>
  withQuantity
    ? { prizeDescription: '', prizeValue: '', quantity: '1', imageUrl: '' }
    : { prizeDescription: '', prizeValue: '', imageUrl: '' };

export function blankWizardForm() {
  return {
    drawType: '',
    name: '',
    description: '',
    // Entry period, as days ("YYYY-MM-DD", IST): entries open at the start of the first day and
    // close at the end of the last one. The draw date keeps its time ("YYYY-MM-DDTHH:mm").
    startDate: '',
    endDate: '',
    revealDate: '',
    minBillAmount: '',
    // The goal for the number of entries ("Entry progress" on the list). Required.
    entryTarget: '',
    // Optional picture shown at the top of the customer page.
    bannerUrl: '',
    // Participating stores: every active store, or only the ones in storeIds.
    allStores: true,
    storeIds: [],
    // Every new draw takes one entry per bill (the customer types the bill amount on the QR form).
    entryRule: 'one_per_bill',
    // Extra GPS check on QR entries, on top of the store QR.
    requireLocation: false,
    // Optional customer details on the entry form: off / optional / required.
    customerFields: { gender: 'off', dateOfBirth: 'off' },
    grand: blankLevel(false),
    second: blankLevel(true),
    third: blankLevel(true),
    // Optional smaller prizes after the Third Prize: index 0 is the 4th Prize, index 1 the 5th, and so on.
    smaller: [],
    // Last step: one tick that the owner will hand over the prizes and knows the draw type is fixed once published.
    confirmed: false,
  };
}

/** Id of the element that shows a field's error: 'second.quantity' -> 'ld-second-quantity'. */
export const errorFieldId = (key) => `ld-${key.replace(/\./g, '-')}`;

/** How many smaller prizes (4th, 5th, …) can be added on top of the three required levels. */
export const MAX_SMALLER_PRIZES = MAX_PRIZE_CATEGORIES - REQUIRED_PRIZE_LEVELS;

/** Form key of a smaller prize, by its position: 0 -> 'p4' (rank 4). Also the prefix of its error keys. */
export const smallerKey = (index) => `p${index + REQUIRED_PRIZE_LEVELS + 1}`;

/** Position in form.smaller of a smaller prize's key ('p4' -> 0), or -1 for grand/second/third. */
export function smallerIndex(key) {
  const match = /^p(\d+)$/.exec(key);
  return match ? Number(match[1]) - REQUIRED_PRIZE_LEVELS - 1 : -1;
}

const WHOLE_RUPEES = /^[\d,]+$/;
const WHOLE_NUMBER = /^\d+$/;

/** The stores the draw will run at: every active store, or the chosen ones. */
export function selectedStores(form, stores = []) {
  if (form.allStores !== false) return stores;
  const chosen = new Set((form.storeIds || []).map(String));
  return stores.filter((s) => chosen.has(String(s._id)));
}

/** The day part of an entry date: "2026-10-13" (older drafts and saved draws carry a time too). */
export const entryDay = (value) => String(value ?? '').slice(0, 10);

/** When entries open: the start of that day, India time, as an ISO string (null if empty). */
export const entryOpensIso = (day) => (entryDay(day) ? istInputToIso(`${entryDay(day)}T00:00`) : null);

/** When entries close: the end of that day (23:59), India time, as an ISO string (null if empty). */
export const entryClosesIso = (day) => (entryDay(day) ? istInputToIso(`${entryDay(day)}T23:59`) : null);

/** What's wrong with the entry target ("" when it's fine). */
export function entryTargetError(value) {
  const text = String(value ?? '').trim();
  if (!text) return 'Enter how many entries you are aiming for.';
  if (!WHOLE_RUPEES.test(text) || parseAmount(text) < 1) return 'Enter a whole number, like 500.';
  if (parseAmount(text) > 10000000) return 'Use a target of 1,00,00,000 or less.';
  return '';
}

function nameError(form) {
  const name = form.name.trim();
  if (!name) return 'Enter a name for the draw.';
  if (name.length < 3) return 'Use at least 3 characters.';
  return '';
}

/** Step 1, in page order: name, entry period, draw date, minimum bill, entry target. */
function detailsErrors(form, { now, published }) {
  const errors = {};
  const name = nameError(form);
  if (name) errors.name = name;
  // A published draw keeps its dates and minimum bill; only the name and the target are checked.
  if (!published) {
    const start = entryOpensIso(form.startDate);
    const end = entryClosesIso(form.endDate);
    const reveal = istInputToIso(form.revealDate);
    if (!start) errors.startDate = 'Pick the day entries open.';
    if (!end) errors.endDate = 'Pick the day entries close.';
    else if (start && new Date(end) <= new Date(start)) errors.endDate = 'Entries must close on or after the day they open.';
    else if (new Date(end) <= now) errors.endDate = 'Pick today or a later day.';
    if (!reveal) errors.revealDate = 'Pick the draw date and time.';
    else if (end && new Date(reveal) < new Date(end)) errors.revealDate = 'The draw must be after the day entries close.';

    // Every entry is one bill; 0 means any bill.
    const amount = String(form.minBillAmount ?? '').trim();
    if (!amount) errors.minBillAmount = 'Enter the minimum bill amount.';
    else if (!WHOLE_RUPEES.test(amount)) errors.minBillAmount = 'Enter a whole number of rupees, like 1000.';
  }
  const targetError = entryTargetError(form.entryTarget);
  if (targetError) errors.entryTarget = targetError;
  return errors;
}

/** Step 3: the draw type, the stores and the one confirmation. */
function drawTypeErrors(form, { stores, published }) {
  const errors = {};
  // Editing a published draw: type and stores are fixed, nothing new to confirm.
  if (published) return errors;
  if (!DRAW_TYPES.includes(form.drawType)) errors.drawType = 'Choose how you want to run the draw.';
  if (form.allStores === false && !(form.storeIds || []).length) {
    errors.stores = 'Choose at least one store.';
  } else {
    const storeIssue = storeProblem(form.drawType, selectedStores(form, stores), { requireLocation: form.requireLocation === true });
    if (storeIssue) errors.stores = storeIssue;
  }
  if (!form.confirmed) errors.confirmed = 'Tick this box to confirm.';
  return errors;
}

function levelErrors(errors, key, level, label) {
  if (!level.prizeDescription.trim()) errors[`${key}.prizeDescription`] = `Name the ${label}.`;
  const quantity = String(level.quantity ?? '').trim();
  if (!WHOLE_NUMBER.test(quantity) || Number(quantity) < 1) {
    errors[`${key}.quantity`] = `Enter how many people win the ${label} (1 or more).`;
  }
  const prizeValueText = String(level.prizeValue ?? '').trim();
  if (parseAmount(level.prizeValue) <= 0) errors[`${key}.prizeValue`] = `Enter what each ${label} is worth.`;
  else if (!WHOLE_RUPEES.test(prizeValueText)) errors[`${key}.prizeValue`] = 'Enter a whole number of rupees, like 5000.';
}

function prizeErrors(form) {
  const errors = {};
  if (!form.grand.prizeDescription.trim()) errors['grand.prizeDescription'] = 'Name the Grand Prize.';
  const grandValueText = String(form.grand.prizeValue ?? '').trim();
  if (parseAmount(form.grand.prizeValue) <= 0) errors['grand.prizeValue'] = 'Enter what the Grand Prize is worth.';
  else if (!WHOLE_RUPEES.test(grandValueText)) errors['grand.prizeValue'] = 'Enter a whole number of rupees, like 5000.';
  levelErrors(errors, 'second', form.second, prizeLevelLabel(2));
  levelErrors(errors, 'third', form.third, prizeLevelLabel(3));
  const smaller = form.smaller || [];
  smaller.forEach((level, i) => levelErrors(errors, smallerKey(i), level, prizeLevelLabel(i + REQUIRED_PRIZE_LEVELS + 1)));

  const winners =
    1 + parseAmount(form.second.quantity) + parseAmount(form.third.quantity) + smaller.reduce((sum, l) => sum + parseAmount(l.quantity), 0);
  if (Object.keys(errors).length === 0 && winners > MAX_TOTAL_WINNERS) {
    errors['second.quantity'] = `A draw can have at most ${MAX_TOTAL_WINNERS.toLocaleString('en-IN')} winners.`;
  }
  return errors;
}

/** Every problem on one step, keyed by field, in the order the fields appear on the page. */
/** Steps: 1 details, 2 prizes, 3 draw type and stores (then publish). */
export function stepErrors(step, form, { stores = [], now = new Date(), published = false } = {}) {
  switch (step) {
    case 1:
      return detailsErrors(form, { now, published });
    case 2:
      return prizeErrors(form);
    case 3:
      return drawTypeErrors(form, { stores, published });
    default:
      return {};
  }
}

const levelBody = (level, rank) => ({
  rank,
  prizeDescription: level.prizeDescription.trim(),
  prizeValue: parseAmount(level.prizeValue),
  quantity: rank === 1 ? 1 : parseAmount(level.quantity),
  imageUrl: level.imageUrl || null,
});

const customerFieldsBody = (form) => ({
  gender: form.customerFields?.gender || 'off',
  dateOfBirth: form.customerFields?.dateOfBirth || 'off',
});

/**
 * What POST /api/lucky-draws/campaigns (and PATCH for a draft) expects. With `published`, only what
 * a published draw may still change (PATCH /campaigns/:id).
 */
export function buildCampaignBody(form, { published = false } = {}) {
  const prizes = [
    levelBody(form.grand, 1),
    levelBody(form.second, 2),
    levelBody(form.third, 3),
    ...(form.smaller || []).map((level, i) => levelBody(level, i + REQUIRED_PRIZE_LEVELS + 1)),
  ];
  const editable = {
    name: form.name.trim(),
    description: form.description.trim(),
    bannerUrl: form.bannerUrl || null,
    entryTarget: String(form.entryTarget ?? '').trim() ? parseAmount(form.entryTarget) : null,
    prizes,
    requireLocation: form.requireLocation === true,
    customerFields: customerFieldsBody(form),
  };
  if (published) return editable;
  return {
    ...editable,
    allStores: form.allStores !== false,
    ...(form.allStores === false ? { storeIds: form.storeIds } : {}),
    entryRule: 'one_per_bill',
    drawType: form.drawType,
    name: form.name.trim(),
    description: form.description.trim(),
    startDate: entryOpensIso(form.startDate),
    endDate: entryClosesIso(form.endDate),
    revealDate: istInputToIso(form.revealDate),
    minBillAmount: parseAmount(form.minBillAmount),
    prizes,
  };
}

const levelForm = (tier, withQuantity) => ({
  prizeDescription: tier?.prizeDescription || '',
  prizeValue: tier?.prizeValue ? formatNumber(tier.prizeValue) : '',
  ...(withQuantity ? { quantity: String(tier?.quantity || 1) } : {}),
  imageUrl: tier?.imageUrl || '',
});

/** A saved Lucky Draw (GET /campaigns/:id) as the wizard's form, for editing. */
export function formFromCampaign(campaign) {
  const byRank = new Map((campaign.prizeTiers || []).map((t) => [t.rank, t]));
  const smallerRanks = [...byRank.keys()].filter((r) => r > REQUIRED_PRIZE_LEVELS).sort((a, b) => a - b);
  return {
    ...blankWizardForm(),
    drawType: campaign.drawType || '',
    name: campaign.name || '',
    description: campaign.description || '',
    startDate: campaign.startDate ? entryDay(toISTInputValue(campaign.startDate)) : '',
    endDate: campaign.endDate ? entryDay(toISTInputValue(campaign.endDate)) : '',
    revealDate: toISTInputValue(campaign.revealDate || campaign.endDate),
    minBillAmount: formatNumber(campaign.minBillAmount || 0),
    entryTarget: campaign.entryTarget ? formatNumber(campaign.entryTarget) : '',
    bannerUrl: campaign.bannerUrl || '',
    allStores: campaign.allStores !== false,
    storeIds: (campaign.assignedStores || []).map((s) => String(s.storeId)),
    entryRule: campaign.entryRule || 'one_per_customer',
    requireLocation: campaign.requireLocation === true,
    customerFields: { gender: campaign.customerFields?.gender || 'off', dateOfBirth: campaign.customerFields?.dateOfBirth || 'off' },
    grand: levelForm(byRank.get(1), false),
    second: levelForm(byRank.get(2), true),
    third: levelForm(byRank.get(3), true),
    smaller: smallerRanks.map((rank) => levelForm(byRank.get(rank), true)),
  };
}
