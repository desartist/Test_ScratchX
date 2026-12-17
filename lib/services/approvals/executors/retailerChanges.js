/**
 * Approval types that change one retailer (docs/super-distributor.md, P1 step 12). Raised by the
 * Super Distributor or the retailer's Distributor; ScratchX approves; the retailer is told.
 *  - SUBSCRIPTION_CANCEL: cancels the retailer's current plan (no refund is made here).
 *  - RETAILER_EDIT: business name, address, city, state, pincode, GST number, store name; and
 *    the owner's name and phone only for a Super Distributor ScratchX authorized to see contacts
 *    (P1 step 14). The email (their sign-in) is never changed this way.
 *  - ADD_STORE: lets the retailer have 1–5 more stores than their plan allows, at no charge.
 *  - SPECIAL_DISCOUNT: % (1–90) or ₹ off their next plan purchase, valid up to 90 days, single
 *    use (applied by payment/create-order; lib/services/network/specialDiscountService.js).
 */
import Subscription from '@/models/subscriptionModel';
import Account from '@/models/accountModel';
import SpecialDiscount from '@/models/specialDiscountModel';
import Notification from '@/models/notificationModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { currentSubscriptions } from '@/lib/services/network/retailerStatus';
import { activeDiscountFor } from '@/lib/services/network/specialDiscountService';
import { requireId, accountInScope, label, opt } from './helpers';

const ROLES = ['Super_Distributor', 'Distributor'];
const DAY = 24 * 60 * 60 * 1000;
const tidy = (v) => (typeof v === 'string' ? v.trim() : v);

async function tellRetailer(merchantId, title, message) {
  try {
    await Notification.create({ ownerId: merchantId, ownerType: 'merchant', type: 'system_alert', title, message, severity: 'info' });
  } catch (error) {
    console.error('[Approvals] retailer notice failed:', error);
  }
}

// ─── SUBSCRIPTION_CANCEL ──────────────────────────────────────────────────────

async function currentPlanOf(merchantId, session) {
  const sub = (await currentSubscriptions([merchantId])).get(String(merchantId));
  if (!sub || sub.status === 'cancelled') throw new ConflictError('This retailer has no plan to cancel.');
  return Subscription.findById(sub._id).session(session || null).lean();
}

export const SUBSCRIPTION_CANCEL = {
  label: 'Cancel a retailer’s plan',
  requesterRoles: ROLES,
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const retailer = await accountInScope(scope, 'merchant', id);
    const sub = await currentPlanOf(id);
    return {
      payload: { merchantId: id },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(retailer),
      snapshot: { planType: sub.planType, status: sub.status, validUntil: sub.unlimitedScratches?.validUntil || null },
    };
  },
  async execute(payload, { session, requesterScope }) {
    await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    const sub = await currentPlanOf(payload.merchantId, session);
    const now = new Date();
    const done = await Subscription.updateOne(
      { _id: sub._id, status: { $ne: 'cancelled' } },
      { $set: { status: 'cancelled', cancelledAt: now, 'unlimitedScratches.isActive': false } },
      opt(session)
    );
    if (done.modifiedCount !== 1) throw new ConflictError('The plan changed meanwhile.');
    await Account.updateOne({ _id: payload.merchantId }, { $set: { activePlan: null } }, opt(session));
    return { merchantId: payload.merchantId, subscriptionId: String(sub._id), before: { status: sub.status, planType: sub.planType }, after: { status: 'cancelled' } };
  },
  async after(result) {
    await tellRetailer(result.merchantId, 'Your plan was cancelled', `Your ${result.before.planType} plan has been cancelled. Contact your distributor or ScratchX support with any questions.`);
  },
};

// ─── RETAILER_EDIT ────────────────────────────────────────────────────────────

const GST = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}[Z]{1}[0-9]{1}$/;
const EDITABLE = {
  businessName: { path: 'businessInfo.businessName', max: 200 },
  address: { path: 'businessInfo.address', max: 500 },
  city: { path: 'businessInfo.city', max: 100 },
  state: { path: 'businessInfo.state', max: 100 },
  pincode: { path: 'businessInfo.pincode', test: (v) => /^[1-9]\d{5}$/.test(v), message: 'Pincode must be 6 digits.' },
  gstNumber: { path: 'businessInfo.gstNumber', test: (v) => GST.test(v), message: 'That isn’t a valid GST number.' },
  storeName: { path: 'profile.storeName', max: 200 },
};
// Contacts: only with "Authorized" contacts (scope.contactsVisible).
const CONTACTS = {
  ownerName: { path: 'name', max: 120 },
  phone: { path: 'phone', test: (v) => /^[6-9]\d{9}$/.test(v), message: 'Phone must be a 10-digit Indian mobile number.' },
};
const current = (retailer, path) => path.split('.').reduce((o, k) => o?.[k], retailer) ?? null;

function changesFor(retailer, payload, { contacts = false } = {}) {
  const changes = {};
  for (const [key, rule] of Object.entries({ ...EDITABLE, ...(contacts ? CONTACTS : {}) })) {
    if (payload?.[key] === undefined) continue;
    let value = tidy(payload[key]);
    if (key === 'gstNumber' && value) value = String(value).toUpperCase();
    if (value === '' || value === null) {
      if (['businessName', 'city', 'state', 'ownerName', 'phone'].includes(key)) throw new ValidationError(`${key} can’t be empty.`);
      value = null;
    }
    if (value !== null && rule.max && String(value).length > rule.max) throw new ValidationError(`${key} is too long.`);
    if (value !== null && rule.test && !rule.test(value)) throw new ValidationError(rule.message);
    if (value !== current(retailer, rule.path)) changes[key] = value;
  }
  if (!Object.keys(changes).length) throw new ValidationError('Change at least one detail.');
  return changes;
}

export const RETAILER_EDIT = {
  label: 'Correct a retailer’s details',
  requesterRoles: ROLES,
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const retailer = await accountInScope(scope, 'merchant', id);
    const changes = changesFor(retailer, payload, { contacts: !!scope.contactsVisible });
    const rules = { ...EDITABLE, ...CONTACTS };
    return {
      payload: { merchantId: id, ...changes },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(retailer),
      snapshot: { before: Object.fromEntries(Object.keys(changes).map((k) => [k, current(retailer, rules[k].path)])), after: changes },
    };
  },
  async execute(payload, { session, requesterScope }) {
    const retailer = await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    const { merchantId, ...fields } = payload;
    const changes = changesFor(retailer, fields, { contacts: !!requesterScope.contactsVisible });
    const rules = { ...EDITABLE, ...CONTACTS };
    const set = Object.fromEntries(Object.entries(changes).map(([k, v]) => [rules[k].path, v]));
    await Account.updateOne({ _id: merchantId }, { $set: set }, opt(session));
    return { merchantId, parentId: retailer.parentId ? String(retailer.parentId) : null, label: changes.businessName || changes.storeName || label(retailer), after: changes };
  },
  async after(result) {
    await tellRetailer(result.merchantId, 'Your business details were updated', `ScratchX updated: ${Object.keys(result.after).join(', ')}.`);
    if (result.after.pincode && result.parentId) {
      // A new pincode in another distributor's territory raises a compliance flag (step 11).
      const { checkTerritory } = await import('@/lib/services/network/territoryTools');
      await checkTerritory({ pincode: result.after.pincode, distributorId: result.parentId, subject: { type: 'Account', id: result.merchantId, label: result.label } });
    }
  },
};

// ─── ADD_STORE ────────────────────────────────────────────────────────────────

export const ADD_STORE = {
  label: 'Allow a retailer more stores',
  requesterRoles: ROLES,
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const retailer = await accountInScope(scope, 'merchant', id);
    const count = Number(payload?.count ?? 1);
    if (!Number.isInteger(count) || count < 1 || count > 5) throw new ValidationError('Add between 1 and 5 stores.');
    await currentPlanOf(id).catch(() => {
      throw new ConflictError('This retailer has no plan; stores come with a plan.');
    });
    return {
      payload: { merchantId: id, count },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(retailer),
      snapshot: { extraStoreAllowance: retailer.extraStoreAllowance || 0 },
    };
  },
  async execute(payload, { session, requesterScope }) {
    const retailer = await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    await Account.updateOne({ _id: payload.merchantId }, { $inc: { extraStoreAllowance: payload.count } }, opt(session));
    const before = retailer.extraStoreAllowance || 0;
    return { merchantId: payload.merchantId, count: payload.count, before: { extraStoreAllowance: before }, after: { extraStoreAllowance: before + payload.count } };
  },
  async after(result) {
    await tellRetailer(result.merchantId, 'You can add more stores', `ScratchX added ${result.count} store${result.count === 1 ? '' : 's'} to your plan's limit, at no charge.`);
  },
};

// ─── SPECIAL_DISCOUNT ─────────────────────────────────────────────────────────

function checkDiscount(payload, now) {
  const kind = payload?.kind;
  if (!['percent', 'amount'].includes(kind)) throw new ValidationError('Choose a percentage or a rupee amount.');
  const value = Math.round(Number(payload?.value) * 100) / 100;
  if (!Number.isFinite(value) || value <= 0) throw new ValidationError('Enter the discount.');
  if (kind === 'percent' && value > 90) throw new ValidationError('A discount can be at most 90%.');
  if (kind === 'amount' && value > 2998) throw new ValidationError('A discount can be at most ₹2,998.');
  const validUntil = new Date(payload?.validUntil);
  if (Number.isNaN(validUntil.getTime()) || validUntil <= now) throw new ValidationError('Pick a valid-until date in the future.');
  if (validUntil - now > 90 * DAY) throw new ValidationError('A discount can last at most 90 days.');
  return { kind, value, validUntil };
}

export const SPECIAL_DISCOUNT = {
  label: 'Give a retailer a special discount',
  requesterRoles: ROLES,
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const retailer = await accountInScope(scope, 'merchant', id);
    const d = checkDiscount(payload, new Date());
    if (await activeDiscountFor(id)) throw new ConflictError('This retailer already has an unused special discount.');
    return {
      payload: { merchantId: id, kind: d.kind, value: d.value, validUntil: d.validUntil.toISOString() },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(retailer),
      snapshot: { discount: d.kind === 'percent' ? `${d.value}% off` : `₹${d.value} off`, validUntil: d.validUntil },
    };
  },
  async execute(payload, { session, request, requesterScope }) {
    await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    const d = checkDiscount(payload, new Date());
    if (await activeDiscountFor(payload.merchantId, { session })) throw new ConflictError('This retailer already has an unused special discount.');
    const [discount] = await SpecialDiscount.create(
      [{ merchantId: payload.merchantId, kind: d.kind, value: d.value, validUntil: d.validUntil, approvalRequestId: request._id, requestedBy: request.requesterId }],
      { session }
    );
    return { merchantId: payload.merchantId, discountId: String(discount._id), kind: d.kind, value: d.value, validUntil: d.validUntil };
  },
  async after(result) {
    const off = result.kind === 'percent' ? `${result.value}%` : `₹${result.value}`;
    const until = new Date(result.validUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
    await tellRetailer(result.merchantId, 'A special discount for you', `${off} off your next ScratchX plan purchase, until ${until}. It is applied at checkout.`);
  },
};
