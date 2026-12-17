/**
 * The remaining approval types (P1 step 12) on a replica set: SPECIAL_DISCOUNT,
 * SUBSCRIPTION_CANCEL, RETAILER_EDIT, ADD_STORE, GRANT_EXCLUSIVITY, APPOINTMENT_TERM_CHANGE and
 * LEAD_MERGE — requested, approved by ScratchX, applied in the approval's transaction.
 */
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Account = require('@/models/accountModel').default;
const ApprovalRequest = require('@/models/approvalRequestModel').default;
const Notification = require('@/models/notificationModel').default;
const PlatformAuditLog = require('@/models/platformAuditLogModel').default;
const Session = require('@/models/sessionModel').default;
const Subscription = require('@/models/subscriptionModel').default;
const SpecialDiscount = require('@/models/specialDiscountModel').default;
const Region = require('@/models/regionModel').default;
const Lead = require('@/models/leadModel').default;
const Task = require('@/models/taskModel').default;
const { createRequest, transition } = require('@/lib/services/approvals/approvalService');
const { setDistributorSuperDistributor } = require('@/lib/services/network/hierarchyService');
const platformAccessService = require('@/lib/services/platformAccessService').default;

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [Account, ApprovalRequest, Notification, PlatformAuditLog, Session, Subscription, SpecialDiscount, Region, Lead, Task]) await M.createCollection().catch(() => {});
  for (const M of [Account, ApprovalRequest]) await M.init();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

const DAY = 864e5;
let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `m${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

let admin;
let sd;
let dist;
let shop;
beforeEach(async () => {
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, phone: '9876543210', businessInfo: { businessName: 'Kochi Mart', city: 'Kochi', state: 'Kerala', address: '1 Road' } });
  await Subscription.create({ ownerType: 'merchant', ownerId: shop._id, merchantId: shop._id, planType: 'CORE', status: 'active', unlimitedScratches: { isActive: true, validUntil: new Date(Date.now() + 200 * DAY) } });
});

const ask = (who, type, payload) => createRequest(who, { type, payload, reason: 'Please', submit: true });
const approveAs = async (who, r) => {
  if (r.status === 'submitted') await transition(sd, r._id, 'forward', { recommendation: 'approve', note: 'ok' });
  return transition(admin, r._id, 'approve', { note: 'ok' });
};

it('SPECIAL_DISCOUNT: one at a time; checked bounds; the retailer is told', async () => {
  const validUntil = new Date(Date.now() + 30 * DAY).toISOString();
  await expect(ask(dist, 'SPECIAL_DISCOUNT', { merchantId: String(shop._id), kind: 'percent', value: 95, validUntil })).rejects.toMatchObject({ statusCode: 400 });
  await expect(ask(dist, 'SPECIAL_DISCOUNT', { merchantId: String(shop._id), kind: 'percent', value: 10, validUntil: new Date(Date.now() + 120 * DAY).toISOString() })).rejects.toMatchObject({ statusCode: 400 });
  const r = await ask(dist, 'SPECIAL_DISCOUNT', { merchantId: String(shop._id), kind: 'percent', value: 10, validUntil });
  expect((await approveAs(dist, r)).status).toBe('executed');
  expect(await SpecialDiscount.findOne({ merchantId: shop._id }).lean()).toMatchObject({ kind: 'percent', value: 10, status: 'active' });
  expect(await Notification.countDocuments({ ownerId: shop._id, title: 'A special discount for you' })).toBe(1);
  await expect(ask(sd, 'SPECIAL_DISCOUNT', { merchantId: String(shop._id), kind: 'amount', value: 200, validUntil })).rejects.toMatchObject({ statusCode: 409 });
});

it('SUBSCRIPTION_CANCEL and ADD_STORE', async () => {
  const store = await ask(sd, 'ADD_STORE', { merchantId: String(shop._id), count: 2 });
  await approveAs(sd, store);
  expect((await Account.findById(shop._id).lean()).extraStoreAllowance).toBe(2);
  expect(await platformAccessService.getMaxStoresForAccount(shop._id)).toBe(3); // CORE 1 + 2
  await expect(ask(sd, 'ADD_STORE', { merchantId: String(shop._id), count: 9 })).rejects.toMatchObject({ statusCode: 400 });

  const cancel = await ask(sd, 'SUBSCRIPTION_CANCEL', { merchantId: String(shop._id) });
  expect(cancel.snapshot).toMatchObject({ planType: 'CORE', status: 'active' });
  expect((await approveAs(sd, cancel)).status).toBe('executed');
  expect(await Subscription.findOne({ ownerId: shop._id }).lean()).toMatchObject({ status: 'cancelled', unlimitedScratches: { isActive: false } });
  await expect(ask(sd, 'SUBSCRIPTION_CANCEL', { merchantId: String(shop._id) })).rejects.toMatchObject({ statusCode: 409 });
});

it('RETAILER_EDIT: business fields only, only real changes', async () => {
  await expect(ask(dist, 'RETAILER_EDIT', { merchantId: String(shop._id), businessName: 'Kochi Mart' })).rejects.toMatchObject({ statusCode: 400 }); // no change
  await expect(ask(dist, 'RETAILER_EDIT', { merchantId: String(shop._id), pincode: '12' })).rejects.toMatchObject({ statusCode: 400 });
  const r = await ask(dist, 'RETAILER_EDIT', { merchantId: String(shop._id), businessName: 'Kochi Super Mart', pincode: '682001', phone: '9000000000' });
  expect(r.payload).toEqual({ merchantId: String(shop._id), businessName: 'Kochi Super Mart', pincode: '682001' }); // phone dropped
  await approveAs(dist, r);
  const after = await Account.findById(shop._id).lean();
  expect(after.businessInfo).toMatchObject({ businessName: 'Kochi Super Mart', pincode: '682001', city: 'Kochi' });
  expect(after.phone).toBe('9876543210');
});

it('GRANT_EXCLUSIVITY and APPOINTMENT_TERM_CHANGE: the Super Distributor’s own', async () => {
  await expect(ask(sd, 'GRANT_EXCLUSIVITY', {})).rejects.toMatchObject({ statusCode: 409 }); // no region yet
  await Region.create({ name: 'Kerala', code: `K${seq}`, states: ['Kerala'], superDistributorId: sd._id });
  await approveAs(sd, await ask(sd, 'GRANT_EXCLUSIVITY', {}));
  expect((await Region.findOne({ superDistributorId: sd._id }).lean()).exclusive).toBe(true);
  await expect(ask(dist, 'GRANT_EXCLUSIVITY', {})).rejects.toMatchObject({ statusCode: 403 });

  await expect(ask(sd, 'APPOINTMENT_TERM_CHANGE', { appointmentEnd: new Date(Date.now() - DAY).toISOString() })).rejects.toMatchObject({ statusCode: 400 });
  const end = new Date(Date.now() + 365 * DAY);
  await approveAs(sd, await ask(sd, 'APPOINTMENT_TERM_CHANGE', { appointmentStart: new Date().toISOString(), appointmentEnd: end.toISOString() }));
  expect(new Date((await Account.findById(sd._id).lean()).profile.appointmentEnd).getTime()).toBe(end.getTime());
});

it('LEAD_MERGE: notes move across, the duplicate becomes Lost and its follow-up is cancelled', async () => {
  const base = { distributorId: dist._id, createdBy: dist._id, ownerName: 'O', phone: '1' };
  const keep = await Lead.create({ ...base, businessName: 'Kochi Mart', status: 'Contacted' });
  const dup = await Lead.create({ ...base, businessName: 'Kochi Mart (dup)', status: 'Meeting Scheduled', pincode: '682001', notes: [{ authorId: dist._id, authorName: 'D', message: 'Owner prefers mornings' }] });
  await Task.create({ type: 'follow_up', title: 'f', assignedTo: dist._id, assignedToRole: 'Distributor', relatedType: 'Lead', relatedId: dup._id, dueAt: new Date(Date.now() + DAY) });
  await expect(ask(dist, 'LEAD_MERGE', { keepLeadId: String(keep._id), mergeLeadId: String(keep._id) })).rejects.toMatchObject({ statusCode: 400 });
  await approveAs(dist, await ask(dist, 'LEAD_MERGE', { keepLeadId: String(keep._id), mergeLeadId: String(dup._id) }));
  const [k, m] = await Promise.all([Lead.findById(keep._id).lean(), Lead.findById(dup._id).lean()]);
  expect(k.notes.map((n) => n.message)).toEqual(['[from Kochi Mart (dup)] Owner prefers mornings']);
  expect(k.pincode).toBe('682001');
  expect(m).toMatchObject({ status: 'Lost', lostReason: 'Merged into Kochi Mart' });
  expect(String(m.mergedIntoId)).toBe(String(keep._id));
  expect(await Task.countDocuments({ relatedId: dup._id, status: 'open' })).toBe(0);
  await expect(ask(dist, 'LEAD_MERGE', { keepLeadId: String(keep._id), mergeLeadId: String(dup._id) })).rejects.toMatchObject({ statusCode: 409 });
});
