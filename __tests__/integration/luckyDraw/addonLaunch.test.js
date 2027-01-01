/** The launch on live: the switch is on, and the offer set by the script reaches every retailer with a plan. */
import { execFile } from 'child_process';
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import Subscription from '@/models/subscriptionModel';
import { LUCKY_DRAW_ADDON_ENABLED } from '@/lib/featureFlags';
import { ADDON_TERMS_APPROVED, addonTerms } from '@/lib/luckyDraw/addonTerms';
import { addonStatus } from '@/lib/services/luckyDraw/addonService';
import { entryAllowance } from '@/lib/services/luckyDraw/entryCredits';
import { newId } from '../../helpers/luckyDrawFixtures';

const NOW = new Date('2027-01-02T12:00:00+05:30');
const setOffer = () =>
  new Promise((resolve) => execFile('node', ['--no-warnings', 'scripts/lucky-draw-addon-offer.mjs', '--opens', '2026-01-01', '--days', '455', '--terms', '2027-01', '--apply'],
    { env: { ...process.env, MONGODB_URI: `mongodb://${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`, DB_URL: '' } }, (error, out, err) => resolve({ code: error?.code || 0, out: out + err })));
async function shop(plan) {
  const _id = newId();
  await Account.collection.insertOne({ _id, role: 'Merchant', email: `${_id}@t.test`, phone: '9812345210' });
  if (plan) await Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: _id, status: 'active', planId: null, ...plan });
  return _id;
}

it('is switched on with approved terms', () => {
  expect(LUCKY_DRAW_ADDON_ENABLED).toBe(true);
  expect(ADDON_TERMS_APPROVED).toBe(true);
});

it('shows nothing until the offer is set, then the card to every retailer with a plan', async () => {
  await LuckyDrawOffer.deleteMany({});
  const shops = {
    oldSmart: await shop({ planType: 'SMART', purchaseDate: new Date('2026-07-10') }),
    newSmart: await shop({ planType: 'SMART', purchaseDate: new Date('2027-01-02') }),
    oldCore: await shop({ planType: 'CORE', purchaseDate: new Date('2026-07-10') }),
  };
  const noPlan = await shop();
  for (const id of Object.values(shops)) {
    expect((await addonStatus(id, NOW)).state).not.toBe('eligible');
    expect((await entryAllowance(id, NOW)).counted).toBe(false);
  }

  const { code, out } = await setOffer();
  expect(code).toBe(0);
  expect(out).toMatch(/31 Mar 2027, 100 free entries for 30 days, terms 2027-01/);
  for (const id of Object.values(shops)) expect(await addonStatus(id, NOW)).toMatchObject({ state: 'eligible', offer: { lastDay: '2027-03-31', freeEntries: 100, freeDays: 30 } });
  expect((await addonStatus(noPlan, NOW)).state).toBe('no_plan');
  expect((await addonStatus(shops.oldSmart, new Date('2027-04-01T00:00:00+05:30'))).state).toBe('offer_closed');
  expect(JSON.stringify(addonTerms((await addonStatus(shops.oldCore, NOW)).offer, null))).toMatch(/free until 31 Mar.* 2027 and gives your business 100 free entries/);
});
