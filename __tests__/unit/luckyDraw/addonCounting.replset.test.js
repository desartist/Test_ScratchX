/** Counting entries on a REPLICA SET (MongoDB Atlas, as in production), where all-or-nothing is a real transaction. */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));

import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import Subscription from '@/models/subscriptionModel';
import { createEntry, withUniqueEntryCode } from '@/lib/services/luckyDraw/entryService';
import { saveWithCredit } from '@/lib/services/luckyDraw/entryCredits';
import { DAY, createCampaign, newId, nextPhone } from '../../helpers/luckyDrawFixtures';

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  for (const M of [LuckyDraw, LuckyDrawCampaign, LuckyDrawCreditLot, LuckyDrawEntry, LuckyDrawLedger, LuckyDrawOffer, Subscription]) await M.init();
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

const ahead = (days) => new Date(Date.now() + days * DAY);
async function shop(...lots) {
  if (!(await LuckyDrawOffer.exists({}))) await LuckyDrawOffer.create({ version: 1, opensAt: ahead(-20), closesAt: ahead(70), freeEntries: 100, freeDays: 30, termsVersion: 'v1' });
  const c = await createCampaign();
  for (const [kind, n] of lots) await LuckyDrawCreditLot.create({ merchantId: c.merchantId, kind, quantity: n, remaining: n, expiresAt: ahead(20), source: `t:${newId()}` });
  return c;
}
const enter = (c, phone = nextPhone()) => createEntry({ campaignId: c._id, storeId: String(c.assignedStores[0].storeId), customerName: 'Asha Verma', customerMobile: phone, consent: true });
const totals = async (c) => {
  const lots = await LuckyDrawCreditLot.find({ merchantId: c.merchantId }).lean();
  return { left: lots.reduce((s, l) => s + l.remaining, 0), entries: await LuckyDrawEntry.countDocuments({ campaignId: c._id }), used: await LuckyDrawLedger.countDocuments({ merchantId: c.merchantId, type: 'used' }) };
};

it('20 customers at once with 5 left: exactly 5 tickets, 5 used, 0 left', async () => {
  const c = await shop(['free', 3], ['paid', 2]);
  const all = await Promise.allSettled(Array.from({ length: 20 }, () => enter(c)));
  expect(all.filter((r) => r.status === 'rejected' && r.reason.code !== 'NO_ENTRIES')).toEqual([]);
  expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
  expect(await totals(c)).toEqual({ left: 0, entries: 5, used: 5 });
}, 30000);

it('20 at once with enough left: 20 tickets, each used once', async () => {
  const c = await shop(['free', 50]);
  await Promise.all(Array.from({ length: 20 }, () => enter(c)));
  expect(await totals(c)).toEqual({ left: 30, entries: 20, used: 20 });
}, 30000);

it('the same customer five times at once: one ticket, one used', async () => {
  const c = await shop(['free', 10]);
  const phone = nextPhone();
  const all = await Promise.allSettled(Array.from({ length: 5 }, () => enter(c, phone)));
  expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of all) if (r.status === 'rejected') expect(r.reason.code).toBe('ALREADY_REGISTERED');
  expect(await totals(c)).toEqual({ left: 9, entries: 1, used: 1 });
});

it('a ticket code that is really taken: a new one is made and one entry is used', async () => {
  const c = await shop(['free', 10]);
  const { entry } = await enter(c);
  const { _id, createdAt, updatedAt, __v, creditLotId, customerKey, ...same } = entry;
  const codes = [entry.entryCode, 'SX-2K26-000001'];
  await withUniqueEntryCode(
    (entryCode) => saveWithCredit({
      merchantId: c.merchantId,
      now: new Date(),
      save: async ({ _id: id, creditLotId: lotId, session }) => (await LuckyDrawEntry.create([{ ...same, _id: id, creditLotId: lotId, entryNumber: 999, entryCode }], { session }))[0],
    }),
    () => codes.shift(),
  );
  expect(codes).toEqual([]);
  expect(await totals(c)).toEqual({ left: 8, entries: 2, used: 2 });
});

it('nothing is saved when the ledger can not be', async () => {
  const c = await shop(['free', 10]);
  const broken = jest.spyOn(LuckyDrawLedger, 'create').mockRejectedValueOnce(new Error('db down'));
  await expect(enter(c)).rejects.toThrow('db down');
  broken.mockRestore();
  expect(await totals(c)).toEqual({ left: 10, entries: 0, used: 0 });
});
