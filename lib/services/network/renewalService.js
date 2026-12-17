/**
 * Renewals and retention (docs/super-distributor.md, P1 step 4).
 *
 *  - Renewal groups for a retailer's current (latest non-cancelled, non-trial) plan:
 *      due_7 / due_15 / due_30: validUntil within 7 / 15 / 30 days;
 *      grace: ended within `renewalGraceDays` (still counts as a renewal if they buy now);
 *      lapsed: ended before that and not renewed.
 *  - At risk: paying, has run a campaign, but no customer scans or Lucky Draw entries in the
 *    last `atRiskInactiveDays` (a setting, default 30).
 *  - Daily (app/api/cron/network-daily):
 *      a plan renewal reminder to the retailer (in-app and email) once per window — 30, 15
 *      and 7 days before the end — logged on the subscription (`renewalReminders`);
 *      a `renewal` task for whoever looks after the retailer (their Sales Executive, else
 *      their distributor) once per subscription, when it enters the 30-day window;
 *      renewal tasks close themselves when the retailer renews (done) or lapses past grace
 *      (cancelled).
 *  - A Super Distributor can send a reminder by hand (at most one per retailer every 7 days).
 */
import Subscription from '@/models/subscriptionModel';
import Account from '@/models/accountModel';
import Task from '@/models/taskModel';
import Notification from '@/models/notificationModel';
import { sendRenewalReminderEmail } from '@/lib/emailService';
import { ConflictError, TooManyRequestsError, AuthorizationError } from '@/lib/errors';
import { assertInScope } from './scope';
import { networkSettings } from './metrics';
import { currentSubscriptions, retailerName } from './retailerStatus';
import { notifyAssigned } from './taskService';

const DAY = 24 * 60 * 60 * 1000;
export const REMINDER_WINDOWS = ['30', '15', '7'];
export const MANUAL_REMINDER_GAP_DAYS = 7;
const key = (id) => String(id);

export const daysLeftOf = (validUntil, now = new Date()) => Math.ceil((new Date(validUntil).getTime() - now.getTime()) / DAY);

/** The reminder window a plan with `daysLeft` days to go is in: '7', '15', '30' or null. */
export function reminderWindow(daysLeft) {
  if (daysLeft <= 0) return null;
  if (daysLeft <= 7) return '7';
  if (daysLeft <= 15) return '15';
  if (daysLeft <= 30) return '30';
  return null;
}

/** { daysLeft, group } for a retailer's current subscription; group is null when nothing is due. */
export function renewalState(sub, { now = new Date(), graceDays = 15 } = {}) {
  const validUntil = sub?.unlimitedScratches?.validUntil;
  if (!sub || sub.status === 'trial' || !validUntil) return { daysLeft: null, group: null };
  const daysLeft = daysLeftOf(validUntil, now);
  if (daysLeft > 30) return { daysLeft, group: null };
  if (daysLeft > 0) return { daysLeft, group: `due_${reminderWindow(daysLeft)}` };
  return { daysLeft, group: new Date(validUntil).getTime() > now.getTime() - graceDays * DAY ? 'grace' : 'lapsed' };
}

export { lastCustomerActivity } from './retailerStatus';

// ─── Reminders to retailers ───────────────────────────────────────────────────

async function remindRetailer(merchant, sub, { now, manual = false }) {
  const daysLeft = daysLeftOf(sub.unlimitedScratches.validUntil, now);
  const ended = daysLeft <= 0;
  const when = new Date(sub.unlimitedScratches.validUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  await Notification.create({
    ownerId: merchant._id,
    ownerType: 'merchant',
    type: 'renewal_reminder',
    title: ended ? 'Your plan has ended' : `Your plan ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
    message: ended
      ? `Your ${sub.planType} plan ended on ${when}. Renew to keep your campaigns running.`
      : `Your ${sub.planType} plan ends on ${when}. Renew now so your campaigns keep running without a break.`,
    severity: ended || daysLeft <= 7 ? 'high' : 'medium',
    actionUrl: '/billing/plans',
    actionText: 'Renew plan',
    metadata: { subscriptionId: key(sub._id), daysLeft: String(daysLeft), manual: String(manual) },
  });
  if (merchant.email) {
    await sendRenewalReminderEmail(merchant.email, { merchantName: merchant.name, planType: sub.planType, validUntil: sub.unlimitedScratches.validUntil, daysLeft });
  }
}

/**
 * One reminder per window per subscription. The window is claimed on the subscription before
 * sending, so two runs can't both send it. A retailer first seen at 10 days left gets the
 * 15-day reminder only.
 */
export async function sendDueRenewalReminders({ now = new Date() } = {}) {
  const subs = await Subscription.find({
    ownerType: 'merchant',
    status: 'active',
    'unlimitedScratches.validUntil': { $gt: now, $lte: new Date(now.getTime() + 30 * DAY) },
  })
    .select('ownerId planType status unlimitedScratches.validUntil renewalReminders')
    .lean();
  const current = await currentSubscriptions(subs.map((s) => s.ownerId));
  const merchants = new Map(
    (await Account.find({ _id: { $in: subs.map((s) => s.ownerId) }, role: 'Merchant', status: 'active' }).select('name email').lean()).map((m) => [key(m._id), m])
  );
  let sent = 0;
  for (const sub of subs) {
    if (key(current.get(key(sub.ownerId))?._id) !== key(sub._id)) continue; // already renewed
    const merchant = merchants.get(key(sub.ownerId));
    if (!merchant) continue;
    const window = reminderWindow(daysLeftOf(sub.unlimitedScratches.validUntil, now));
    if (!window || (sub.renewalReminders || []).some((r) => r.window === window)) continue;
    const claim = await Subscription.updateOne(
      { _id: sub._id, 'renewalReminders.window': { $ne: window } },
      { $push: { renewalReminders: { window, sentAt: now } } }
    );
    if (!claim.modifiedCount) continue;
    try {
      await remindRetailer(merchant, sub, { now });
      sent += 1;
    } catch (error) {
      console.error('[renewalService] reminder failed:', error);
    }
  }
  return { checked: subs.length, sent };
}

/** A Super Distributor reminds one of their retailers now (at most once every 7 days). */
export async function sendManualRenewalReminder(actor, scope, merchantId, { now = new Date() } = {}) {
  if (scope.readOnly || actor.role !== 'Super_Distributor') throw new AuthorizationError('Only the Super Distributor can send reminders to their retailers.');
  await assertInScope(scope, 'merchant', merchantId);
  const merchant = await Account.findById(merchantId).select('name email status profile.storeName businessInfo.businessName').lean();
  if (merchant.status !== 'active') throw new ConflictError('This retailer’s account is not active.');
  const sub = (await currentSubscriptions([merchant._id])).get(key(merchant._id));
  const settings = await networkSettings();
  const { daysLeft, group } = renewalState(sub, { now, graceDays: settings.renewalGraceDays });
  if (!group) throw new ConflictError(sub && sub.status !== 'trial' ? `Their plan has ${daysLeft} days left; reminders start 30 days before the end.` : 'This retailer has no paid plan to renew.');
  const full = await Subscription.findById(sub._id).select('renewalReminders').lean();
  const lastManual = (full.renewalReminders || []).filter((r) => r.window === 'manual').sort((a, b) => b.sentAt - a.sentAt)[0];
  if (lastManual && now.getTime() - new Date(lastManual.sentAt).getTime() < MANUAL_REMINDER_GAP_DAYS * DAY) {
    throw new TooManyRequestsError(`A reminder went on ${new Date(lastManual.sentAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}. You can send another 7 days after that.`);
  }
  await Subscription.updateOne({ _id: sub._id }, { $push: { renewalReminders: { window: 'manual', sentAt: now, sentBy: actor._id } } });
  await remindRetailer(merchant, { ...sub, planType: sub.planType }, { now, manual: true });
  return { merchantId: merchant._id, businessName: retailerName(merchant), daysLeft };
}

// ─── Renewal tasks for whoever looks after the retailer ───────────────────────

async function caretakerOf(merchant) {
  if (!merchant.parentId) return null;
  const [distributor, executive] = await Promise.all([
    Account.findOne({ _id: merchant.parentId, role: 'Distributor', status: 'active' }).select('name email role superDistributorId profile.companyName').lean(),
    merchant.assignedSalesExecutiveId
      ? Account.findOne({ _id: merchant.assignedSalesExecutiveId, role: 'Sales_Executive', status: 'active', parentId: merchant.parentId }).select('name email role').lean()
      : null,
  ]);
  if (!distributor) return null;
  return { distributor, assignee: executive || distributor };
}

/**
 * When a retailer's plan enters the 30-day window, one `renewal` task for their Sales
 * Executive (else their distributor), due 7 days before the end (or tomorrow, if later).
 */
export async function createRenewalTasks({ now = new Date() } = {}) {
  const subs = await Subscription.find({
    ownerType: 'merchant',
    status: 'active',
    'unlimitedScratches.validUntil': { $gt: now, $lte: new Date(now.getTime() + 30 * DAY) },
  })
    .select('ownerId planType unlimitedScratches.validUntil')
    .lean();
  if (!subs.length) return { created: 0 };
  const current = await currentSubscriptions(subs.map((s) => s.ownerId));
  const have = new Set((await Task.find({ sourceKey: { $in: subs.map((s) => `renewal:${s._id}`) } }).select('sourceKey').lean()).map((t) => t.sourceKey));
  const merchants = new Map(
    (await Account.find({ _id: { $in: subs.map((s) => s.ownerId) }, role: 'Merchant' }).select('name email parentId assignedSalesExecutiveId profile.storeName businessInfo.businessName').lean()).map((m) => [key(m._id), m])
  );
  let created = 0;
  for (const sub of subs) {
    const sourceKey = `renewal:${sub._id}`;
    if (have.has(sourceKey) || key(current.get(key(sub.ownerId))?._id) !== key(sub._id)) continue;
    const merchant = merchants.get(key(sub.ownerId));
    const who = merchant && (await caretakerOf(merchant));
    if (!who) continue;
    const end = new Date(sub.unlimitedScratches.validUntil);
    const dueAt = new Date(Math.max(end.getTime() - 7 * DAY, Math.min(now.getTime() + DAY, end.getTime())));
    const shop = retailerName(merchant);
    try {
      const task = await Task.create({
        type: 'renewal',
        title: `Renewal: ${shop}`,
        notes: `${sub.planType} plan ends ${end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}`,
        assignedTo: who.assignee._id,
        assignedToRole: who.assignee.role,
        distributorId: who.distributor._id,
        superDistributorId: who.distributor.superDistributorId || null,
        relatedType: 'Account',
        relatedId: merchant._id,
        relatedLabel: shop,
        dueAt,
        sourceKey,
        history: [{ event: 'created', detail: 'Plan ends within 30 days', byName: 'ScratchX', at: now }],
      });
      created += 1;
      await notifyAssigned(task, who.assignee, null);
    } catch (error) {
      if (error?.code !== 11000) console.error('[renewalService] task failed:', error); // 11000: another run made it
    }
  }
  return { created };
}

/** Open renewal tasks close when the retailer renews (done) or lapses past grace (cancelled). */
export async function closeSettledRenewalTasks({ now = new Date() } = {}) {
  const open = await Task.find({ type: 'renewal', status: 'open', sourceKey: /^renewal:/ }).select('sourceKey relatedId dueAt').lean();
  if (!open.length) return { renewed: 0, lapsed: 0 };
  const settings = await networkSettings();
  const current = await currentSubscriptions(open.map((t) => t.relatedId));
  const subs = new Map(
    (await Subscription.find({ _id: { $in: open.map((t) => t.sourceKey.slice('renewal:'.length)) } }).select('unlimitedScratches.validUntil').lean()).map((s) => [key(s._id), s])
  );
  let renewed = 0;
  let lapsed = 0;
  for (const t of open) {
    const subId = t.sourceKey.slice('renewal:'.length);
    const latest = current.get(key(t.relatedId));
    if (latest && key(latest._id) !== subId && latest.status === 'active') {
      await Task.updateOne(
        { _id: t._id, status: 'open' },
        { $set: { status: 'done', completedAt: now, onTime: now <= t.dueAt, outcome: 'Retailer renewed' }, $push: { history: { event: 'completed', detail: 'Retailer renewed', byName: 'ScratchX', at: now } } }
      );
      renewed += 1;
      continue;
    }
    const end = subs.get(subId)?.unlimitedScratches?.validUntil;
    // The same subscription extended past the 30-day window also counts as renewed.
    if (latest && key(latest._id) === subId && end && daysLeftOf(end, now) > 30) {
      await Task.updateOne(
        { _id: t._id, status: 'open' },
        { $set: { status: 'done', completedAt: now, onTime: now <= t.dueAt, outcome: 'Plan extended' }, $push: { history: { event: 'completed', detail: 'Plan extended', byName: 'ScratchX', at: now } } }
      );
      renewed += 1;
      continue;
    }
    if (end && new Date(end).getTime() < now.getTime() - settings.renewalGraceDays * DAY) {
      await Task.updateOne(
        { _id: t._id, status: 'open' },
        { $set: { status: 'cancelled' }, $push: { history: { event: 'cancelled', detail: 'Not renewed within grace', byName: 'ScratchX', at: now } } }
      );
      lapsed += 1;
    }
  }
  return { renewed, lapsed };
}
