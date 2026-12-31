/**
 * lib/demo/luckyDrawDemo.js — the six Lucky Draw demo draws, moved out of
 * scripts/seed-lucky-draw-demo.js so the demo.thescratchx.com seed can share them. Same draws as
 * the script made before; customers now get phone numbers no real person can have.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Store from '@/models/storeModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { isActiveDraw } from '@/lib/luckyDraw/display';
import { DEMO_NAMES, createDemoLuckyDraws, removeMerchantLuckyDraws } from '@/lib/demo/luckyDrawDemo';

const STORES = [
  ['andheri', 'Andheri West', 'SXDEMOAW', 19.1364, 72.8296],
  ['bandra', 'Bandra', 'SXDEMOBD', 19.0607, 72.8362],
  ['thane', 'Thane', 'SXDEMOTH', 19.2296, 72.9736],
];

async function setup() {
  const merchant = await Account.create({ email: 'ld-demo@demo.thescratchx.com', role: 'Merchant', status: 'active' });
  const stores = {};
  for (const [key, name, code, latitude, longitude] of STORES) {
    stores[key] = (await Store.create({
      merchant_id: merchant._id, store_name: name, store_code: code, address: `${name} market`, city: 'Mumbai',
      state: 'Maharashtra', pincode: '400053', latitude, longitude, contact_person: 'Demo', contact_number: '5500000099', status: 'active',
    })).toObject();
  }
  return { merchant: merchant.toObject(), stores };
}

it('creates the six draws in their stages, with the same numbers as before', async () => {
  const { merchant, stores } = await setup();
  const now = new Date('2026-12-17T06:30:00Z');
  const created = await createDemoLuckyDraws({ merchant, stores, now });

  const campaigns = await LuckyDrawCampaign.find({ merchantId: merchant._id }).lean();
  expect(campaigns.map((c) => c.name).sort()).toEqual(Object.values(DEMO_NAMES).sort());
  const byName = Object.fromEntries(campaigns.map((c) => [c.name, c]));
  expect(byName[DEMO_NAMES.diwali]).toMatchObject({ drawType: 'digital', status: 'active', entryCounter: 40 });
  expect(byName[DEMO_NAMES.navratri]).toMatchObject({ drawType: 'live_online', status: 'active', entryCounter: 52 });
  expect(byName[DEMO_NAMES.ganesh]).toMatchObject({ drawType: 'physical', status: 'active', entryCounter: 45 });
  expect(byName[DEMO_NAMES.monsoon]).toMatchObject({ drawType: 'digital', status: 'ended', entryCounter: 60 });
  expect(byName[DEMO_NAMES.weekend]).toMatchObject({ drawType: 'physical', status: 'paused', entryCounter: 12 });
  expect(byName[DEMO_NAMES.newYear]).toMatchObject({ drawType: 'live_online', status: 'draft' });
  expect(byName[DEMO_NAMES.navratri].endDate.getTime()).toBe(now.getTime() - 60 * 60 * 1000); // closed 1 hour ago

  // One active draw per retailer, as everywhere: its QR is the one on the dashboard.
  expect(campaigns.filter((c) => isActiveDraw(c, now)).map((c) => c.name)).toEqual([DEMO_NAMES.diwali]);

  expect(await LuckyDrawEntry.countDocuments()).toBe(40 + 52 + 45 + 60 + 12);
  expect(await LuckyDraw.countDocuments()).toBe(5);
  const winners = await LuckyDrawWinner.find().lean();
  expect(winners).toHaveLength(16);
  expect(winners.filter((w) => w.status === 'redeemed')).toHaveLength(11);
  expect(created.monsoon.winners).toHaveLength(16);

  // Nobody real: 55… numbers and example.com addresses only.
  const entries = await LuckyDrawEntry.find().select('customerPhone customerEmail').lean();
  for (const e of entries) {
    expect(e.customerPhone).toMatch(/^55\d{8}$/);
    expect(e.customerEmail).toMatch(/@example\.com$/);
  }
  expect(new Set(entries.map((e) => e.customerPhone)).size).toBe(entries.length);
});

it('makes the same customers on every run, and removes everything it made', async () => {
  const { merchant, stores } = await setup();
  const now = new Date('2026-12-17T06:30:00Z');
  const names = async () => (await LuckyDrawEntry.find().sort({ campaignId: 1, entryNumber: 1 }).select('customerName customerPhone').lean())
    .map((e) => `${e.customerName} ${e.customerPhone}`);

  await createDemoLuckyDraws({ merchant, stores, now });
  const first = await names();
  expect(await removeMerchantLuckyDraws(merchant._id)).toBe(6);
  for (const Model of [LuckyDrawCampaign, LuckyDraw, LuckyDrawEntry, LuckyDrawWinner]) expect(await Model.countDocuments()).toBe(0);

  await createDemoLuckyDraws({ merchant, stores, now });
  expect(await names()).toEqual(first);
});

it('needs all three demo stores', async () => {
  const { merchant, stores } = await setup();
  await expect(createDemoLuckyDraws({ merchant, stores: { andheri: stores.andheri }, now: new Date() })).rejects.toThrow('store "bandra" is missing');
  expect(mongoose.connection.readyState).toBe(1);
});
