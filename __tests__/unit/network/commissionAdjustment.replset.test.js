/**
 * COMMISSION_ADJUSTMENT (P1 step 7) on a replica set: a dispute on one commission line, approved
 * by ScratchX, writes one adjustment line in the approval's transaction; the original is never
 * edited; a line can't go below zero; only your own (or, for a Super Distributor, your
 * distributors') original lines can be disputed.
 */
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Account = require('@/models/accountModel').default;
const Commission = require('@/models/commissionModel').default;
const Notification = require('@/models/notificationModel').default;
const PlatformAuditLog = require('@/models/platformAuditLogModel').default;
const ApprovalRequest = require('@/models/approvalRequestModel').default;
const Session = require('@/models/sessionModel').default;
const { createRequest, transition } = require('@/lib/services/approvals/approvalService');
const { setDistributorSuperDistributor } = require('@/lib/services/network/hierarchyService');
const { netOf } = require('@/lib/services/network/commissionLedger');

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [Account, Commission, Notification, PlatformAuditLog, ApprovalRequest, Session]) await M.createCollection().catch(() => {});
  for (const M of [Account, ApprovalRequest, Commission]) await M.init();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `j${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

let admin;
let sd;
let dist;
let shop;
let line;
let overrideLine;
beforeEach(async () => {
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  shop = await make('Merchant', { parentId: dist._id, superDistributorId: sd._id, profile: { storeName: 'Kochi Mart' } });
  const base = { merchantId: shop._id, salesAmount: 2099, status: 'pending', period: '2026-12', basis: 'payment' };
  line = await Commission.create({ ...base, kind: 'direct', distributorId: dist._id, earnerRole: 'Distributor', commissionRate: 10, commissionAmount: 209.9, totalEarning: 209.9, sourceKey: `payment:p${++seq}:direct` });
  overrideLine = await Commission.create({ ...base, kind: 'override', distributorId: sd._id, earnerRole: 'Super_Distributor', sourceDistributorId: dist._id, commissionRate: 2, commissionAmount: 41.98, totalEarning: 41.98, sourceKey: `payment:p${seq}:override` });
});

const dispute = (who, commission, amount) =>
  createRequest(who, { type: 'COMMISSION_ADJUSTMENT', payload: { commissionId: String(commission._id), amount }, reason: 'Wrong rate applied', submit: true });

it('a distributor’s dispute: its Super Distributor forwards, ScratchX approves, one adjustment line is written', async () => {
  const r = await dispute(dist, line, 20.1);
  expect(r.snapshot).toMatchObject({ net: 209.9, after: 230 });
  await transition(sd, r._id, 'forward', { recommendation: 'approve', note: 'Their rate is 11%' });
  const done = await transition(admin, r._id, 'approve', { note: 'OK' });
  expect(done.status).toBe('executed');

  const adjustment = await Commission.findOne({ kind: 'adjustment' }).lean();
  expect(adjustment).toMatchObject({ totalEarning: 20.1, status: 'approved', notes: 'Wrong rate applied' });
  expect(String(adjustment.distributorId)).toBe(String(dist._id));
  expect(String(adjustment.adjustsCommissionId)).toBe(String(line._id));
  expect((await Commission.findById(line._id).lean()).totalEarning).toBe(209.9); // never edited
  expect(await netOf(line._id)).toBe(230);
});

it('takes off, but never below zero; amounts are checked', async () => {
  await expect(dispute(dist, line, -300)).rejects.toMatchObject({ statusCode: 409 });
  await expect(dispute(dist, line, 0)).rejects.toMatchObject({ statusCode: 400 });
  await expect(dispute(dist, line, 200000)).rejects.toMatchObject({ statusCode: 400 });
  const r = await dispute(sd, overrideLine, -41.98);
  expect((await transition(admin, r._id, 'approve', { note: 'Refunded offline' })).status).toBe('executed');
  expect(await netOf(overrideLine._id)).toBe(0);
});

it('whose lines: your own; a Super Distributor also their distributors’; never others; never a correction line', async () => {
  const stranger = await make('Distributor');
  await expect(dispute(stranger, line, 5)).rejects.toMatchObject({ statusCode: 404 });
  await expect(dispute(dist, overrideLine, 5)).rejects.toMatchObject({ statusCode: 404 }); // the override isn't the distributor's
  await expect(dispute(sd, line, 5)).resolves.toBeTruthy(); // a network distributor's line
  const reversal = await Commission.create({ kind: 'reversal', distributorId: dist._id, merchantId: shop._id, salesAmount: 0, commissionAmount: -209.9, totalEarning: -209.9, status: 'pending', adjustsCommissionId: line._id, sourceKey: `reversal:${line._id}` });
  await expect(dispute(dist, reversal, 5)).rejects.toMatchObject({ statusCode: 409 });
});
