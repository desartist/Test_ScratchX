/**
 * Commission approval and payouts (P1 step 8) on a replica set (payouts run in transactions):
 * approve → build (reserves the lines) → send for approval → approve (needs verified details,
 * snapshots them) → sending → completed (UTR; lines paid). Cancel and fail release the lines;
 * a line is never in two payouts; the earner is told; the earner's view shows only the last 4.
 */
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Account = require('@/models/accountModel').default;
const Commission = require('@/models/commissionModel').default;
const DistributorPayout = require('@/models/distributorPayoutModel').default;
const Notification = require('@/models/notificationModel').default;
const {
  approveCommissions,
  createPayout,
  movePayout,
  earnerPayouts,
  setBankVerified,
  commissionQueue,
} = require('@/lib/services/network/payoutService');

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [Account, Commission, DistributorPayout, Notification]) await M.createCollection().catch(() => {});
  for (const M of [Account, Commission, DistributorPayout]) await M.init();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `y${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const bank = { accountHolderName: 'Asha K', accountNumber: '123456789012', ifscCode: 'HDFC0001234', bankName: 'HDFC Bank', qrCodeImage: 'data:image/png;base64,AA' };

let admin;
let dist;
let merchant;
const line = (extra) =>
  Commission.create({ kind: 'direct', distributorId: dist._id, earnerRole: 'Distributor', merchantId: merchant._id, salesAmount: 2099, commissionAmount: 209.9, totalEarning: 209.9, status: 'pending', period: '2026-11', sourceKey: `t:${++seq}`, ...extra });

beforeEach(async () => {
  admin = await make('Super_Admin');
  dist = await make('Distributor', { profile: { companyName: 'Asha Distributors' }, paymentDetails: bank });
  merchant = await make('Merchant', { parentId: dist._id });
});

it('approve commission, up to a month', async () => {
  await line();
  await line({ period: '2026-12' });
  await line({ kind: 'reversal', totalEarning: -50, commissionAmount: -50, period: '2026-11' });
  expect((await commissionQueue({ status: 'pending' })).find((e) => String(e._id) === String(dist._id)).pending).toEqual({ total: 369.8, count: 3 });
  const res = await approveCommissions(admin, dist._id, { upToPeriod: '2026-11' });
  expect(res).toMatchObject({ approved: 2, total: 159.9 });
  expect(await Commission.countDocuments({ distributorId: dist._id, status: 'pending' })).toBe(1);
  expect(await Notification.countDocuments({ ownerId: dist._id, type: 'commission_earned' })).toBe(1);
  await expect(approveCommissions(admin, dist._id, { upToPeriod: '2026-11' })).rejects.toMatchObject({ statusCode: 409 });
  await expect(approveCommissions(admin, dist._id, { upToPeriod: 'Nov' })).rejects.toMatchObject({ statusCode: 400 });
});

it('the full payout: build, approve after verification, send, complete; lines paid', async () => {
  await line({ status: 'approved' });
  await line({ status: 'approved', kind: 'adjustment', totalEarning: 20.1, commissionAmount: 20.1 });
  await line({ status: 'pending' }); // not approved: not paid

  const draft = await createPayout(admin, dist._id);
  expect(draft).toMatchObject({ status: 'draft', payoutAmount: 230, totalCommissions: 209.9, adjustments: 20.1, commissionCount: 2, earnerRole: 'Distributor' });
  expect(draft.payoutId).toMatch(/^PO-2K\d\d-\d{6}$/);
  expect(await Commission.countDocuments({ payoutId: draft._id })).toBe(2);
  await expect(createPayout(admin, dist._id)).rejects.toMatchObject({ statusCode: 409 }); // the lines are taken

  await movePayout(admin, draft._id, 'submit', { reason: 'Monthly run' });
  // Not verified yet: can't approve.
  await expect(movePayout(admin, draft._id, 'approve', { reason: 'ok', paymentMethod: 'bank_transfer' })).rejects.toThrow(/Verify/);
  await setBankVerified(admin, dist._id, true);
  await expect(movePayout(admin, draft._id, 'approve', { reason: 'ok', paymentMethod: 'upi' })).rejects.toThrow(/UPI/); // none on file
  await expect(movePayout(admin, draft._id, 'complete', { reason: 'x', utrNumber: 'UTR123456' })).rejects.toMatchObject({ statusCode: 409 }); // skipping steps
  const approved = await movePayout(admin, draft._id, 'approve', { reason: 'ok', paymentMethod: 'bank_transfer' });
  expect(approved.payout.bankDetails).toMatchObject({ accountNumber: '123456789012', ifscCode: 'HDFC0001234', bankName: 'HDFC Bank' });

  await movePayout(admin, draft._id, 'process', { reason: 'Sent from HDFC' });
  await expect(movePayout(admin, draft._id, 'complete', { reason: 'done', utrNumber: '12' })).rejects.toMatchObject({ statusCode: 400 });
  const done = await movePayout(admin, draft._id, 'complete', { reason: 'done', utrNumber: 'HDFCN52026121612345' });
  expect(done.payout).toMatchObject({ status: 'completed', utrNumber: 'HDFCN52026121612345' });
  expect(await Commission.countDocuments({ payoutId: draft._id, status: 'paid' })).toBe(2);
  expect(await Commission.countDocuments({ distributorId: dist._id, status: 'pending' })).toBe(1);
  expect((await DistributorPayout.findById(draft._id).lean()).history.map((h) => h.to)).toEqual(['draft', 'pending_approval', 'approved', 'processing', 'completed']);
  expect(await Notification.countDocuments({ ownerId: dist._id, type: 'payout_processed', title: 'Payout sent' })).toBe(1);

  const mine = await earnerPayouts(dist._id);
  expect(mine[0]).toMatchObject({ status: 'completed', paidTo: 'A/c ••••9012', payoutAmount: 230 });
  expect(JSON.stringify(mine)).not.toContain('123456789012');
});

it('cancel and fail release or keep the lines; retry works; negative totals are refused', async () => {
  await line({ status: 'approved' });
  const first = await createPayout(admin, dist._id);
  await movePayout(admin, first._id, 'cancel', { reason: 'Wrong month' });
  expect(await Commission.countDocuments({ payoutId: null, status: 'approved' })).toBe(1); // free again

  await setBankVerified(admin, dist._id, true);
  const second = await createPayout(admin, dist._id);
  for (const [act, extra] of [['submit'], ['approve', { paymentMethod: 'bank_transfer' }], ['process']]) await movePayout(admin, second._id, act, { reason: 'r', ...extra });
  await expect(movePayout(admin, second._id, 'fail', { reason: '' })).rejects.toMatchObject({ statusCode: 400 });
  await movePayout(admin, second._id, 'fail', { reason: 'IFSC rejected by bank' });
  expect(await Commission.countDocuments({ payoutId: second._id, status: 'approved' })).toBe(1); // still held while it's retried
  await movePayout(admin, second._id, 'process', { reason: 'Retry' });
  await movePayout(admin, second._id, 'complete', { reason: 'ok', utrNumber: 'UTR998877' });
  expect(await Commission.countDocuments({ payoutId: second._id, status: 'paid' })).toBe(1);

  await line({ status: 'approved', kind: 'reversal', totalEarning: -300, commissionAmount: -300 });
  await expect(createPayout(admin, dist._id)).rejects.toMatchObject({ statusCode: 409 }); // net below zero
});

it('verification: needs details to verify; unverifying blocks approval', async () => {
  const bare = await make('Super_Distributor');
  await expect(setBankVerified(admin, bare._id, true)).rejects.toMatchObject({ statusCode: 409 });
  await expect(setBankVerified(admin, merchant._id, true)).rejects.toMatchObject({ statusCode: 404 });
  await setBankVerified(admin, dist._id, true);
  await setBankVerified(admin, dist._id, false);
  await line({ status: 'approved' });
  const p = await createPayout(admin, dist._id);
  await movePayout(admin, p._id, 'submit', { reason: 'r' });
  await expect(movePayout(admin, p._id, 'approve', { reason: 'r', paymentMethod: 'bank_transfer' })).rejects.toThrow(/Verify/);
});
