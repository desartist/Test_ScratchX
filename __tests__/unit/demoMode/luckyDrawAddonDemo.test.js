/** The demo with the Lucky Draw add-on on: the Retailer has it, the Wholesaler can activate it, and it all adds up. */
jest.mock('@/lib/featureFlags', () => ({ ...jest.requireActual('@/lib/featureFlags'), LUCKY_DRAW_ADDON_ENABLED: true }));

import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import { DEMO_PERSONAS } from '@/lib/demoMode';
import { seedDemo } from '@/lib/demo/seedDemo';
import { DEMO_NAMES } from '@/lib/demo/luckyDrawDemo';
import { addonStatus, entryHistory } from '@/lib/services/luckyDraw/addonService';

const NOW = new Date('2026-12-17T08:00:00Z');
beforeAll(async () => {
  const { host, port } = mongoose.connection;
  await mongoose.disconnect();
  await mongoose.connect(`mongodb://${host}:${port}/`, { dbName: 'jest_addon_demo' });
});
const idOf = async (persona) => (await Account.findOne({ email: DEMO_PERSONAS[persona].email }).lean())._id;

it('the full demo: 40 of the Retailer’s 100 used by the Diwali draw, the Wholesaler can activate', async () => {
  await seedDemo({ now: NOW, dataset: 'full' });
  const retailer = await idOf('retailer');
  expect(await addonStatus(retailer, NOW)).toMatchObject({ state: 'active', free: { granted: 100, used: 40, left: 60, expired: false }, paidLeft: 0 });
  expect(await addonStatus(await idOf('wholesaler'), NOW)).toMatchObject({ state: 'eligible', offer: { freeEntries: 100 }, phone: expect.stringContaining('002') });
  const [{ sum }] = await LuckyDrawLedger.aggregate([{ $group: { _id: null, sum: { $sum: '$delta' } } }]);
  expect(sum).toBe(60);
  expect(await LuckyDrawEntry.countDocuments({ creditLotId: { $type: 'objectId' } })).toBe(40);
  const { items } = await entryHistory(retailer);
  expect(items[0]).toMatchObject({ change: -1, entry: { drawName: DEMO_NAMES.diwali } });
}, 60000);

it('the minimal demo: the Retailer has all 100, and a second seed leaves one offer', async () => {
  await seedDemo({ now: NOW });
  await seedDemo({ now: NOW });
  expect(await addonStatus(await idOf('retailer'), NOW)).toMatchObject({ state: 'active', free: { used: 0, left: 100 } });
  expect((await addonStatus(await idOf('wholesaler'), NOW)).state).toBe('eligible');
  expect(await LuckyDrawOffer.countDocuments()).toBe(1);
}, 60000);
