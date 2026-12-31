/**
 * The Lucky Draw add-on, step 3: one saved entry uses one entry of the business, never more than it has
 * (docs/lucky-draw-addon-prompt.md, sections 3, 7 and 14). Database without transactions;
 * addonCounting.replset.test.js covers one with them.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: false }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import { exec } from 'child_process';
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import LuckyDrawQrCode from '@/models/luckyDrawQrCodeModel';
import Subscription from '@/models/subscriptionModel';
import { requireAuth } from '@/lib/auth';
import { createEntry } from '@/lib/services/luckyDraw/entryService';
import { sendEntryCode } from '@/lib/services/luckyDraw/emailOtpService';
import { runDraw } from '@/lib/services/luckyDraw/drawService';
import { GET as liveQr } from '@/app/api/lucky-draws/campaigns/[id]/live-qr/route';
import { PATCH as setStatus } from '@/app/api/lucky-draws/campaigns/[id]/status/route';
import { GET as history } from '@/app/api/lucky-draws/addon/history/route';
import { POST as newDraw } from '@/app/api/lucky-draws/campaigns/route';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { DAY, createCampaign, newId, nextPhone } from '../../helpers/luckyDrawFixtures';
import { liveToken, postAs, storeIdOf, verifiedAccess } from '../../helpers/luckyDrawQr';

const ago = (days) => new Date(Date.now() - days * DAY);
const ahead = (days) => new Date(Date.now() + days * DAY);

beforeAll(() => Promise.all([LuckyDraw, LuckyDrawCampaign, LuckyDrawCreditLot, LuckyDrawEntry, LuckyDrawLedger, LuckyDrawOffer, LuckyDrawQrCode].map((m) => m.init())));
beforeEach(() => LuckyDrawOffer.create({ version: 1, opensAt: ago(20), closesAt: ahead(70), freeEntries: 100, freeDays: 30, termsVersion: 'v1' }));
afterEach(() => jest.restoreAllMocks());

const plan = (merchantId, extra) => Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: merchantId, status: 'active', planId: null, planType: 'CORE', purchaseDate: ago(100), ...extra });
async function lot(merchantId, { kind = 'free', left = 100, quantity = left || 1, expiresAt = ahead(25) } = {}) {
  const made = await LuckyDrawCreditLot.create({ merchantId, kind, quantity, remaining: left, expiresAt, source: `t:${newId()}` });
  await LuckyDrawLedger.create({ merchantId, lotId: made._id, type: 'granted', delta: quantity, at: new Date() });
  return made;
}
/** A retailer on Core with an open draw, and the lots given. */
async function shop(lots = [], campaign = {}) {
  const c = await createCampaign(campaign);
  await plan(c.merchantId);
  const made = [];
  for (const l of lots) made.push(await lot(c.merchantId, l));
  requireAuth.mockResolvedValue({ account: { _id: c.merchantId, role: 'Merchant' }, error: null });
  return { c, m: c.merchantId, lots: made };
}
const enter = (c, extra = {}) => createEntry({ campaignId: c._id, storeId: storeIdOf(c), customerName: 'Asha Verma', customerMobile: nextPhone(), consent: true, ...extra });
const left = async (l) => (await LuckyDrawCreditLot.findById(l._id).lean()).remaining;
const used = (m) => LuckyDrawLedger.countDocuments({ merchantId: m, type: 'used' });
const entries = (c) => LuckyDrawEntry.countDocuments({ campaignId: c._id });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const NONE = { code: 'NO_ENTRIES', statusCode: 409, message: "This Lucky Draw can't take more entries right now. Please ask the store." };

describe('saving an entry', () => {
  it('uses one each time, with a line in the ledger, and refuses the one after the last', async () => {
    const { c, m, lots: [free] } = await shop([{ left: 2, quantity: 100 }]);
    const a = await enter(c);
    const b = await enter(c);
    expect(await left(free)).toBe(0);
    await expect(enter(c)).rejects.toMatchObject(NONE);
    expect([await left(free), await entries(c), await used(m)]).toEqual([0, 2, 2]);
    for (const { entry } of [a, b]) {
      expect(String(entry.creditLotId)).toBe(String(free._id));
      expect(await LuckyDrawLedger.findOne({ entryId: entry._id }).lean()).toMatchObject({ type: 'used', delta: -1, lotId: free._id });
    }
  });

  it('uses free ones first, then the paid ones that end soonest, and never expired ones', async () => {
    const { c, lots: [old, later, soon, free] } = await shop([
      { left: 5, expiresAt: ago(1) },
      { kind: 'paid', left: 1, expiresAt: ahead(90) },
      { kind: 'paid', left: 1, expiresAt: ahead(5) },
      { left: 1, expiresAt: ahead(60) },
    ]);
    const order = [];
    for (let i = 0; i < 3; i += 1) order.push(String((await enter(c)).entry.creditLotId));
    expect(order).toEqual([free, soon, later].map((l) => String(l._id)));
    await expect(enter(c)).rejects.toMatchObject(NONE);
    expect(await left(old)).toBe(5);
  });

  it('20 customers at once with 5 left: exactly 5 tickets', async () => {
    const { c, m, lots: [a, b] } = await shop([{ left: 3 }, { kind: 'paid', left: 2 }]);
    const all = await Promise.allSettled(Array.from({ length: 20 }, () => enter(c)));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    for (const r of all) if (r.status === 'rejected') expect(r.reason).toMatchObject(NONE);
    expect([await left(a), await left(b), await entries(c), await used(m)]).toEqual([0, 0, 5, 5]);
  });

  it('costs nothing when the entry is refused or can not be saved', async () => {
    const { c, m, lots: [free] } = await shop([{ left: 10 }]);
    const phone = nextPhone();
    await enter(c, { customerMobile: phone });
    // The same customer again, also twice at the same moment for a new one.
    await expect(enter(c, { customerMobile: phone })).rejects.toMatchObject({ code: 'ALREADY_REGISTERED' });
    const other = nextPhone();
    const twice = await Promise.allSettled([enter(c, { customerMobile: other }), enter(c, { customerMobile: other })]);
    expect(twice.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect([await left(free), await entries(c), await used(m)]).toEqual([8, 2, 2]);

    // The ledger line can't be saved: no entry either.
    jest.spyOn(LuckyDrawLedger, 'create').mockRejectedValueOnce(new Error('db down'));
    await expect(enter(c)).rejects.toThrow('db down');
    expect([await left(free), await entries(c), await used(m)]).toEqual([8, 2, 2]);

    // The ticket code was taken: a new one, and still one entry used.
    jest.spyOn(LuckyDrawEntry, 'create').mockRejectedValueOnce(Object.assign(new Error('E11000'), { code: 11000, keyPattern: { entryCode: 1 } }));
    await enter(c);
    expect([await left(free), await entries(c), await used(m)]).toEqual([7, 3, 3]);
  });
});

describe('who is counted', () => {
  it('a Smart retailer from before the offer has no limit, until that plan ends', async () => {
    const c = await createCampaign();
    await plan(c.merchantId, { planType: 'SMART', unlimitedScratches: { grantedAt: ago(100), validUntil: ahead(1) } });
    const { entry } = await enter(c);
    expect(entry.creditLotId).toBeUndefined();
    expect(await LuckyDrawLedger.countDocuments({ merchantId: c.merchantId })).toBe(0);
    await Subscription.updateOne({ ownerId: c.merchantId }, { $set: { 'unlimitedScratches.validUntil': ago(1) } });
    await expect(enter(c)).rejects.toMatchObject(NONE);
  });

  it('a Smart plan bought after the offer opened needs the add-on', async () => {
    const c = await createCampaign();
    await plan(c.merchantId, { planType: 'SMART', purchaseDate: ago(3) });
    await expect(enter(c)).rejects.toMatchObject(NONE);
    await lot(c.merchantId, { left: 1 });
    await enter(c);
  });

  it('nobody, before an offer is set up', async () => {
    await LuckyDrawOffer.deleteMany({});
    const { c } = await shop();
    await enter(c);
  });

  it("one retailer's entries are never used by another", async () => {
    const { lots: [mine] } = await shop([{ left: 5 }]);
    const { c } = await shop();
    await expect(enter(c)).rejects.toMatchObject(NONE);
    expect(await left(mine)).toBe(5);
  });
});

describe('the customer', () => {
  const body = (c, access, phone = nextPhone()) => ({ campaignId: String(c._id), accessToken: access.accessToken, customerName: 'Asha Verma', customerMobile: phone, consent: true });

  it('is told at the scan, before giving details or getting a code, and the QR is not used up', async () => {
    const { c } = await shop([{ left: 0 }]);
    const token = await liveToken(c);
    const refused = await json(await verify(postAs('/x', { campaignId: String(c._id), token })));
    expect(refused).toMatchObject({ status: 409, code: 'NO_ENTRIES', error: NONE.message });
    expect(await LuckyDrawQrCode.findOne({ campaignId: c._id }).lean()).toMatchObject({ status: 'showing' });
    await expect(sendEntryCode({ campaignId: c._id, phone: nextPhone() })).rejects.toMatchObject(NONE);
    // Entries are added: the same QR works at once.
    await lot(c.merchantId, { kind: 'paid', left: 1 });
    expect((await verify(postAs('/x', { campaignId: String(c._id), token }))).status).toBe(200);
  });

  it('who scanned before the last entry went gets no ticket, and can finish when entries are added', async () => {
    const { c, m, lots: [free] } = await shop([{ left: 1 }]);
    const first = await verifiedAccess(c);
    const second = await verifiedAccess(c);
    expect((await participate(postAs('/x', body(c, first), { cookie: first.cookie }))).status).toBe(201);
    const mine = body(c, second);
    const send = async () => json(await participate(postAs('/x', mine, { cookie: second.cookie })));
    expect(await send()).toMatchObject({ status: 409, code: 'NO_ENTRIES', error: NONE.message });
    expect([await left(free), await entries(c), await used(m)]).toEqual([0, 1, 1]);
    await lot(m, { kind: 'paid', left: 5 });
    expect((await send()).status).toBe(201);
  });

  it('losing the race inside the last step keeps the scan too', async () => {
    const { c, m } = await shop([{ left: 1 }]);
    const access = await Promise.all([verifiedAccess(c), verifiedAccess(c), verifiedAccess(c)]);
    const bodies = access.map((a) => body(c, a));
    const results = await Promise.all(access.map(async (a, i) => json(await participate(postAs('/x', bodies[i], { cookie: a.cookie })))));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    await lot(m, { kind: 'paid', left: 5 });
    for (const [i, r] of results.entries()) if (r.status === 409) expect((await participate(postAs('/x', bodies[i], { cookie: access[i].cookie }))).status).toBe(201);
    expect([await entries(c), await used(m)]).toEqual([3, 3]);
  });

  it('pressing Confirm twice makes one ticket and uses one entry', async () => {
    const { c, m, lots: [free] } = await shop([{ left: 10 }]);
    const access = await verifiedAccess(c);
    const mine = body(c, access);
    const both = await Promise.all([1, 2].map(async () => (await participate(postAs('/x', mine, { cookie: access.cookie }))).status));
    expect(both.filter((s) => s === 201)).toHaveLength(1);
    expect([await left(free), await entries(c), await used(m)]).toEqual([9, 1, 1]);
  });
});

describe('the shop', () => {
  const screen = async (c) => json(await liveQr(new Request(`http://localhost/x?store=${storeIdOf(c)}`), { params: Promise.resolve({ id: String(c._id) }) }));
  const start = async (c) => json(await setStatus(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }), { params: Promise.resolve({ id: String(c._id) }) }));

  it('the QR screen says there are none left, and comes back when some are added', async () => {
    const { c, m } = await shop([{ left: 0 }]);
    expect(await screen(c)).toMatchObject({ status: 409, code: 'NO_ENTRIES', error: 'Add entries to continue.', details: { action: 'add' } });
    await lot(m, { kind: 'paid', left: 1 });
    expect((await screen(c)).status).toBe(200);
  });

  it('it sends an owner who can still activate to the add-on, and staff to the owner', async () => {
    const { c, m } = await shop();
    expect(await screen(c)).toMatchObject({ code: 'NO_ENTRIES', details: { action: 'activate' } });
    await LuckyDrawOffer.updateOne({}, { $set: { closesAt: ago(1) } });
    expect(await screen(c)).toMatchObject({ code: 'NO_ENTRIES', details: { action: 'add' } });
    await Account.collection.insertOne({ _id: m, role: 'Merchant', email: `${m}@t.test` });
    requireAuth.mockResolvedValue({ account: { _id: newId(), role: 'Manager', parentId: m }, error: null });
    const staff = await screen(c);
    expect(staff).toMatchObject({ status: 409, code: 'NO_ENTRIES', error: 'Please ask the account owner to add entries.' });
    expect(staff.details).toBeUndefined();
  });

  it('an activated Core retailer can start a draw, with a warning at zero', async () => {
    const { c, lots: [free] } = await shop([{ left: 3 }], { status: 'paused' });
    expect((await start(c)).data).toMatchObject({ status: 'active' });
    await LuckyDrawCampaign.updateOne({ _id: c._id }, { $set: { status: 'paused' }, $unset: { activeSlot: 1 } });
    await LuckyDrawCreditLot.updateOne({ _id: free._id }, { $set: { remaining: 0 } });
    expect(await start(c)).toMatchObject({ status: 200, data: { status: 'active', noEntries: true } });
  });

  it('without the add-on a draw is refused, on Core and on a new Smart plan; an older Smart plan needs nothing', async () => {
    for (const extra of [{}, { planType: 'SMART', purchaseDate: ago(2) }]) {
      const c = await createCampaign({ status: 'paused' });
      await plan(c.merchantId, extra);
      requireAuth.mockResolvedValue({ account: { _id: c.merchantId, role: 'Merchant' }, error: null });
      expect(await start(c)).toMatchObject({ status: 403, code: 'ADDON_REQUIRED' });
      expect(await json(await newDraw(new Request('http://localhost/x', { method: 'POST', body: '{}' })))).toMatchObject({ status: 403, code: 'ADDON_REQUIRED' });
    }
    const c = await createCampaign({ status: 'paused' });
    await plan(c.merchantId, { planType: 'SMART' });
    requireAuth.mockResolvedValue({ account: { _id: c.merchantId, role: 'Merchant' }, error: null });
    const started = await start(c);
    expect(started.status).toBe(200);
    expect(started.data.noEntries).toBeUndefined();
  });

  it('winners are still drawn at zero and after the free entries expired', async () => {
    const { c, lots: [free] } = await shop([{ left: 3 }]);
    for (let i = 0; i < 3; i += 1) await enter(c);
    await LuckyDrawCreditLot.updateOne({ _id: free._id }, { $set: { expiresAt: ago(1) } });
    const draw = await LuckyDraw.findOne({ campaignId: c._id });
    await runDraw(draw._id, { source: 'manual', accountId: c.merchantId });
    expect(await LuckyDraw.findById(draw._id).lean()).toMatchObject({ status: 'completed' });
    expect(await entries(c)).toBe(3);
  });
});

describe('the entry history', () => {
  const page = async (after = '') => json(await history(new Request(`http://localhost/x${after ? `?after=${after}` : ''}`)));

  it('lists every change once, newest first, page by page', async () => {
    const { c, m } = await shop([{ left: 45 }], { name: 'Diwali Draw' });
    const at = new Date();
    const made = [];
    // Several at the very same moment, so a page can end between them.
    for (let i = 0; i < 43; i += 1) made.push((await createEntry({ campaignId: c._id, storeId: storeIdOf(c), customerName: 'Asha Verma', customerMobile: nextPhone(), consent: true }, new Date(at.getTime() + 1000 + Math.floor(i / 5) * 1000))).entryCode);
    const pages = [];
    for (let next = ''; next !== null; next = pages.at(-1).next) pages.push((await page(next)).data);
    expect(pages.map((p) => p.items.length)).toEqual([20, 20, 4]);
    const all = pages.flatMap((p) => p.items);
    expect(new Set(all.map((i) => i.id)).size).toBe(44);
    expect(all.reduce((sum, i) => sum + i.change, 0)).toBe(2);
    expect(all.slice(0, 43).map((i) => i.entry.code).sort()).toEqual([...made].sort());
    expect(all[0]).toMatchObject({ change: -1, kind: 'free', entry: { customerName: 'Asha Verma', drawId: String(c._id), drawName: 'Diwali Draw', storeName: 'Main Store' } });
    const phones = await LuckyDrawEntry.distinct('customerPhone', { campaignId: c._id });
    expect(phones).toHaveLength(43);
    for (const phone of phones) expect(JSON.stringify(all)).not.toContain(`"${phone}`);
    expect(Object.keys(all[0].entry).sort()).toEqual(['code', 'customerName', 'drawId', 'drawName', 'storeName']);
    expect(all.at(-1)).toMatchObject({ change: 45, entry: null });
    expect(await LuckyDrawLedger.countDocuments({ merchantId: m })).toBe(44);
  });

  it("never shows another retailer's, and refuses a made-up page and staff", async () => {
    const { c } = await shop([{ left: 5 }]);
    await enter(c);
    await shop();
    expect((await page()).data).toEqual({ items: [], next: null });
    expect((await page('nonsense')).status).toBe(400);
    requireAuth.mockResolvedValue({ account: { _id: newId(), role: 'Manager' }, error: null });
    expect((await page()).status).toBe(403);
  });
});

it('the check script says when everything adds up, and what does not', async () => {
  const { c, lots: [free] } = await shop([{ left: 5 }]);
  await enter(c);
  const { host, port, name } = mongoose.connection;
  const run = () =>
    new Promise((resolve) => exec('node scripts/lucky-draw-credits-check.mjs', { env: { ...process.env, MONGODB_URI: `mongodb://${host}:${port}/${name}` } }, (error, out) => resolve({ code: error?.code || 0, out })));
  expect(await run()).toMatchObject({ code: 0, out: expect.stringMatching(/All \d+ add up/) });
  await LuckyDrawCreditLot.updateOne({ _id: free._id }, { $inc: { remaining: 2 } });
  expect(await run()).toMatchObject({ code: 1, out: expect.stringContaining('6 are left, the ledger says 4') });
  expect(await left(free)).toBe(6); // only reports
}, 30000);
