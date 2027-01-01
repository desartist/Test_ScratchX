/**
 * Activation on a REPLICA SET (MongoDB Atlas, as in production), where all-or-nothing is a real
 * transaction. addonActivation.test.js covers the database without transactions.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));

import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import Account from '@/models/accountModel';
import AccountCode from '@/models/accountCodeModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import Subscription from '@/models/subscriptionModel';
import { activateAddon, requestActivationCode } from '@/lib/services/luckyDraw/addonService';
import { CODE, useFakeVoixt } from '../../helpers/fakeVoixt';

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [Account, AccountCode, Subscription, LuckyDrawOffer, LuckyDrawActivation, LuckyDrawCreditLot, LuckyDrawLedger, RateLimitBucket]) await M.init();
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});
useFakeVoixt();

const now = new Date('2027-02-10T05:30:00Z');
const sessionId = 'c'.repeat(48);
let n = 0;
async function ready() {
  n += 1;
  if (!(await LuckyDrawOffer.exists({}))) await LuckyDrawOffer.create({ version: 1, opensAt: new Date('2026-12-31T18:30:00Z'), closesAt: new Date('2027-03-31T18:30:00Z'), freeEntries: 100, freeDays: 30, termsVersion: 'v1' });
  const merchantId = new mongoose.Types.ObjectId();
  await Account.collection.insertOne({ _id: merchantId, role: 'Merchant', email: `r${n}@t.test`, phone: `98000200${10 + n}`, isPhoneVerified: false });
  await Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: merchantId, status: 'active', planId: null, planType: 'CORE', purchaseDate: new Date('2026-12-01') });
  await requestActivationCode({ merchantId, sessionId, now });
  return merchantId;
}
const go = (merchantId) => activateAddon({ merchantId, sessionId, code: CODE, acceptTerms: true, now });
const counts = async (merchantId) => [await LuckyDrawActivation.countDocuments({ merchantId }), await LuckyDrawCreditLot.countDocuments({ merchantId }), await LuckyDrawLedger.countDocuments({ merchantId })];

it('ten presses at once give one grant', async () => {
  const id = await ready();
  const all = await Promise.all(Array.from({ length: 10 }, () => go(id)));
  for (const one of all) expect(one).toMatchObject({ state: 'active', free: { left: 100 } });
  expect(await counts(id)).toEqual([1, 1, 1]);
});

it('a failure half way saves nothing, and trying again works', async () => {
  const id = await ready();
  const broken = jest.spyOn(LuckyDrawLedger, 'create').mockRejectedValueOnce(new Error('disk full'));
  await expect(go(id)).rejects.toThrow('disk full');
  broken.mockRestore();
  expect(await counts(id)).toEqual([0, 0, 0]);
  expect((await Account.findById(id).lean()).isPhoneVerified).toBe(false);
  expect(await go(id)).toMatchObject({ state: 'active' });
  expect(await counts(id)).toEqual([1, 1, 1]);
});
