/** The Lucky Draw add-on in the ScratchX admin: who may see and change it, the numbers, and the offer's versions. */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn(), getLoginToken: jest.fn() }));

import Account from '@/models/accountModel';
import AuditLog from '@/models/auditLogModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawAddonEvent from '@/models/luckyDrawAddonEventModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import { requireAuth } from '@/lib/auth';
import { GET as overview, POST as change } from '@/app/api/admin/lucky-draws/addon/route';
import { GET as lines } from '@/app/api/admin/lucky-draws/addon/[merchantId]/route';
import { POST as viewed } from '@/app/api/lucky-draws/addon/viewed/route';
import { DAY, createCampaign, newId } from '../../helpers/luckyDrawFixtures';

const flags = jest.requireMock('@/lib/featureFlags');
beforeAll(() => Promise.all([LuckyDrawActivation, LuckyDrawAddonEvent, LuckyDrawCreditLot, LuckyDrawLedger, LuckyDrawOffer].map((m) => m.init())));
beforeEach(() => {
  flags.LUCKY_DRAW_ADDON_ENABLED = true;
});

const json = async (res) => ({ status: res.status, ...(await res.json()) });
const as = (account) => requireAuth.mockResolvedValue({ account: { _id: newId(), ...account }, error: null });
const boss = () => as({ role: 'Super_Admin' });
const see = async (query = '') => json(await overview(new Request(`http://localhost/x${query}`)));
const save = async (body) => json(await change(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })));
const history = async (id) => json(await lines(new Request('http://localhost/x'), { params: Promise.resolve({ merchantId: String(id) }) }));
const OFFER = { version: 0, firstDay: '2027-01-01', lastDay: '2027-03-31', freeEntries: '100', freeDays: 30, termsVersion: '2027-01' };

let n = 0;
async function activated(name, { used = 0, left = 100 - used, endsIn = 20 } = {}) {
  n += 1;
  const merchantId = newId();
  await Account.collection.insertOne({ _id: merchantId, role: 'Merchant', name, email: `ad${n}@t.test`, phone: '9811111111' });
  await LuckyDrawActivation.create({ merchantId, offerId: newId(), offerVersion: 1, termsVersion: '2027-01', activatedAt: new Date(Date.now() - n * 1000), activatedBy: merchantId });
  const lot = await LuckyDrawCreditLot.create({ merchantId, kind: 'free', quantity: 100, remaining: left, expiresAt: new Date(Date.now() + endsIn * DAY), source: `t:${newId()}` });
  await LuckyDrawLedger.create({ merchantId, lotId: lot._id, type: 'granted', delta: 100, at: new Date() });
  return merchantId;
}

it('the team can look; only a Super Admin can change; retailers can do neither', async () => {
  const id = await activated('Asha');
  for (const adminRole of ['Support', 'Operations', 'Analyst']) {
    as({ role: 'Admin', profile: { adminRole } });
    expect((await see()).status).toBe(200);
    expect((await history(id)).status).toBe(200);
    expect(await save(OFFER)).toMatchObject({ status: 403, error: 'Only a Super Admin can change the offer' });
  }
  as({ role: 'Admin', profile: { adminRole: 'Finance' } });
  expect((await see()).status).toBe(403);
  as({ role: 'Merchant' });
  expect((await see()).status).toBe(403);
  expect((await save(OFFER)).status).toBe(403);
  expect((await history(id)).status).toBe(403);
  expect(await LuckyDrawOffer.countDocuments()).toBe(0);
});

it('saving makes a new version, keeps the price and the history, and is logged', async () => {
  boss();
  expect(await save(OFFER)).toMatchObject({ status: 201, data: { version: 1, lastDay: '2027-03-31', freeEntries: 100, freeDays: 30 } });
  const first = await LuckyDrawOffer.findOne({ version: 1 }).lean();
  expect([first.opensAt, first.closesAt]).toEqual([new Date('2027-01-01T00:00:00+05:30'), new Date('2027-04-01T00:00:00+05:30')]);
  await LuckyDrawOffer.updateOne({ version: 1 }, { $set: { 'pricing.ratePaise': 500 } });

  expect(await save({ ...OFFER, version: 1, lastDay: '2027-04-15' })).toMatchObject({ status: 201, data: { version: 2, lastDay: '2027-04-15' } });
  expect((await LuckyDrawOffer.findOne({ version: 2 }).lean()).pricing.ratePaise).toBe(500);
  // Someone still looking at version 1.
  expect(await save({ ...OFFER, version: 1 })).toMatchObject({ status: 409, error: expect.stringContaining('Someone else just changed') });

  const { data } = await see();
  expect(data.offer).toMatchObject({ version: 2, lastDay: '2027-04-15' });
  expect(data.versions.map((v) => [v.version, v.firstDay, v.lastDay])).toEqual([[2, '2027-01-01', '2027-04-15'], [1, '2027-01-01', '2027-03-31']]);
  const logs = await AuditLog.find({ action: 'LUCKY_DRAW_OFFER_UPDATE' }).sort({ timestamp: 1 }).lean();
  expect(logs).toHaveLength(2);
  expect(logs[1].metadata).toMatchObject({ from: { version: 1 }, to: { version: 2 } });
});

it.each([
  [{ firstDay: '2027-02-31' }, 'first day'], [{ firstDay: '' }, 'first day'], [{ lastDay: 'soon' }, 'last day'], [{ lastDay: '2026-12-31' }, 'on or after'],
  [{ freeEntries: 0 }, 'Free entries'], [{ freeEntries: 1.5 }, 'Free entries'], [{ freeDays: 400 }, 'Free days'], [{ termsVersion: ' ' }, 'terms'],
])('refuses %j', async (wrong, words) => {
  boss();
  expect(await save({ ...OFFER, ...wrong })).toMatchObject({ status: 400, error: expect.stringContaining(words) });
  expect(await LuckyDrawOffer.countDocuments()).toBe(0);
});

it('counts how far retailers got, and what happened to the entries', async () => {
  const [a, b] = [await activated('Asha Stores', { used: 30 }), await activated('Bala Traders', { used: 60, endsIn: -1 })];
  await createCampaign({ merchantId: a }, { withStores: false });
  await createCampaign({ merchantId: b, status: 'draft' }, { withStores: false });
  await LuckyDrawCreditLot.create({ merchantId: a, kind: 'paid', quantity: 50, remaining: 45, expiresAt: new Date(Date.now() + DAY), source: 'order:1' });
  for (const id of [a, a, b]) {
    as({ _id: id, role: 'Merchant' });
    expect((await viewed()).status).toBe(200);
  }
  boss();
  const { data } = await see();
  expect(data.stats).toEqual({ viewed: 2, started: 0, activated: 2, live: 1, free: { given: 200, used: 90, left: 70, expired: 40 }, paidLeft: 45 });
  expect(data.activations.map((x) => [x.name, x.free.used, x.free.left, x.paidLeft])).toEqual([['Asha Stores', 30, 70, 45], ['Bala Traders', 60, 0, 0]]);
  expect(JSON.stringify(data)).not.toMatch(/9811111111|@t\.test/);

  const found = (await see('?q=bala')).data;
  expect([found.total, found.activations.map((x) => x.name)]).toEqual([1, ['Bala Traders']]);
  expect((await see('?q=%28')).data.total).toBe(0);
  expect((await history(a)).data.items).toEqual([expect.objectContaining({ change: 100, kind: 'free' })]);
  expect((await history('nope')).status).toBe(404);
});

it('answers 404 while the add-on is switched off', async () => {
  flags.LUCKY_DRAW_ADDON_ENABLED = false;
  boss();
  for (const res of [await see(), await save(OFFER), await history(newId()), await json(await viewed())]) expect(res.status).toBe(404);
});
