/**
 * The Lucky Draw add-on, step 1: who can activate it, the code, the one free grant, and the dates
 * (docs/lucky-draw-addon-prompt.md, sections 3, 6 and 14).
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn(), getLoginToken: jest.fn() }));
jest.mock('@/lib/services/auditLogService', () => ({ logAction: jest.fn() }));

import Account from '@/models/accountModel';
import AccountCode from '@/models/accountCodeModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawLedger from '@/models/luckyDrawLedgerModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import Subscription from '@/models/subscriptionModel';
import { getLoginToken, requireAuth } from '@/lib/auth';
import { activateAddon, addonStatus, requestActivationCode } from '@/lib/services/luckyDraw/addonService';
import { GET as readAddon } from '@/app/api/lucky-draws/addon/route';
import { POST as sendCode } from '@/app/api/lucky-draws/addon/code/route';
import { POST as activate } from '@/app/api/lucky-draws/addon/activate/route';
import { PUT as saveProfile } from '@/app/api/settings/profile/route';
import { POST as phoneCode } from '@/app/api/settings/profile/phone-code/route';
import { newId } from '../../helpers/luckyDrawFixtures';
import { CODE, useFakeVoixt, voixt } from '../../helpers/fakeVoixt';

const ist = (value) => new Date(`${value}+05:30`);
const OPENS = ist('2027-01-01T00:00:00');
const CLOSES = ist('2027-04-01T00:00:00');
const IN_OFFER = ist('2027-02-10T11:00:00');
const SESSION = 'a'.repeat(48);

beforeAll(() => Promise.all([LuckyDrawActivation, LuckyDrawCreditLot, LuckyDrawLedger, LuckyDrawOffer, RateLimitBucket].map((m) => m.init())));
useFakeVoixt();

const makeOffer = (extra = {}) => LuckyDrawOffer.create({ version: 1, opensAt: OPENS, closesAt: CLOSES, freeEntries: 100, freeDays: 30, termsVersion: '2027-01', ...extra });

let seq = 0;
/** A business with a plan. Raw inserts: the account and plan models' own rules are not what is tested. */
async function business({ phone, plan = { planType: 'CORE' }, ...extra } = {}) {
  seq += 1;
  const _id = newId();
  await Account.collection.insertOne({ _id, role: 'Merchant', name: 'Test_Store', email: `m${seq}@t.test`, phone: phone === undefined ? `+9198000${String(10000 + seq)}` : phone, isPhoneVerified: false, ...extra });
  if (plan) await Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: _id, status: 'active', planId: null, purchaseDate: ist('2026-12-01T10:00:00'), ...plan });
  return _id;
}
const send = (merchantId, now = IN_OFFER, sessionId = SESSION) => requestActivationCode({ merchantId, sessionId, now });
const go = (merchantId, { now = IN_OFFER, code = CODE, sessionId = SESSION, acceptTerms = true } = {}) => activateAddon({ merchantId, sessionId, code, acceptTerms, now });
const nothingGiven = async (merchantId) => {
  expect(await LuckyDrawActivation.countDocuments({ merchantId })).toBe(0);
  expect(await LuckyDrawCreditLot.countDocuments({ merchantId })).toBe(0);
  expect(await LuckyDrawLedger.countDocuments({ merchantId })).toBe(0);
};

describe('activating', () => {
  it('sends the code to the registered number and gives exactly 100 entries for 30 days', async () => {
    await makeOffer();
    const id = await business({ phone: '+919812345210' });
    expect(await addonStatus(id, IN_OFFER)).toMatchObject({ state: 'eligible', phone: '+91 ••••• ••210', businessName: 'Test_Store', pricing: null, offer: { freeEntries: 100, freeDays: 30, lastDay: '2027-03-31' } });

    expect(await send(id)).toMatchObject({ activated: false, sentTo: '+91 ••••• ••210', resendInSeconds: 60 });
    expect(voixt.sent.at(-1).to).toBe('+919812345210');
    const done = await go(id);
    expect(done).toMatchObject({ state: 'active', free: { granted: 100, used: 0, left: 100, lastDay: '2027-03-11', expired: false }, paidLeft: 0 });
    expect(done.free.expiresAt).toEqual(ist('2027-03-12T00:00:00'));

    expect(await LuckyDrawActivation.findOne({ merchantId: id }).lean()).toMatchObject({ offerVersion: 1, termsVersion: '2027-01', activatedAt: IN_OFFER, activatedBy: id });
    expect(await LuckyDrawLedger.find({ merchantId: id }).lean()).toEqual([expect.objectContaining({ type: 'granted', delta: 100 })]);
    expect(await Account.findById(id).select('isPhoneVerified').lean()).toMatchObject({ isPhoneVerified: true });
  });

  it('ten presses at once, and later tries, give one grant and the same answer', async () => {
    await makeOffer();
    const id = await business();
    await send(id);
    const all = await Promise.all(Array.from({ length: 10 }, () => go(id)));
    for (const one of all) expect(one).toMatchObject({ state: 'active', free: { left: 100 } });
    expect(await LuckyDrawActivation.countDocuments({ merchantId: id })).toBe(1);
    expect(await LuckyDrawCreditLot.countDocuments({ merchantId: id })).toBe(1);
    expect(await LuckyDrawLedger.countDocuments({ merchantId: id })).toBe(1);

    // Again, also with a wrong code and after the offer closed: the same activation, no new code.
    expect(await go(id, { code: '000000', now: ist('2027-02-20T10:00:00') })).toMatchObject({ state: 'active', free: { left: 100 } });
    expect(await send(id, ist('2027-05-01T10:00:00'))).toEqual({ activated: true });
    expect(await go(id, { now: ist('2027-05-01T10:00:00') })).toMatchObject({ state: 'no_credits', free: { left: 0, expired: true } });
    expect(await LuckyDrawCreditLot.countDocuments({ merchantId: id })).toBe(1);
  });

  it('the last offer day works to its last minute and lasts 30 days; the next midnight is too late', async () => {
    await makeOffer();
    const last = ist('2027-03-31T23:59:00');
    const [inTime, late] = [await business(), await business()];
    await send(inTime, last);
    expect((await go(inTime, { now: last })).free).toMatchObject({ lastDay: '2027-04-29', expiresAt: ist('2027-04-30T00:00:00') });
    expect((await addonStatus(inTime, ist('2027-04-29T23:59:59'))).state).toBe('active');
    expect(await addonStatus(inTime, ist('2027-04-30T00:00:00'))).toMatchObject({ state: 'no_credits', free: { left: 0, expired: true } });

    // A code sent on 31 March is no use on 1 April.
    await send(late, last);
    await expect(go(late, { now: CLOSES })).rejects.toMatchObject({ code: 'OFFER_CLOSED', statusCode: 409 });
    await expect(send(late, CLOSES)).rejects.toMatchObject({ code: 'OFFER_CLOSED' });
    await nothingGiven(late);
    await expect(send(late, new Date(OPENS.getTime() - 1))).rejects.toMatchObject({ code: 'OFFER_NOT_OPEN' });
  });

  it('gives nothing for a wrong, old or borrowed code, or without the terms', async () => {
    await makeOffer();
    const [id, other] = [await business(), await business()];
    await expect(go(id)).rejects.toMatchObject({ code: 'CODE_EXPIRED' }); // never asked for one
    await send(id);
    await expect(go(id, { acceptTerms: 'yes' })).rejects.toMatchObject({ code: 'TERMS_REQUIRED' });
    await expect(go(id, { code: '111111' })).rejects.toMatchObject({ code: 'CODE_INCORRECT', message: 'The code is incorrect. 4 tries left.' });
    await expect(go(id, { code: '12ab' })).rejects.toMatchObject({ code: 'CODE_INCORRECT' });
    await expect(go(id, { sessionId: 'b'.repeat(48) })).rejects.toMatchObject({ code: 'CODE_EXPIRED' }); // another browser
    await expect(go(id, { sessionId: null })).rejects.toMatchObject({ code: 'CODE_EXPIRED' });
    await expect(go(other)).rejects.toMatchObject({ code: 'CODE_EXPIRED' }); // another business
    await expect(go(id, { now: new Date(IN_OFFER.getTime() + 5 * 60 * 1000) })).rejects.toMatchObject({ code: 'CODE_EXPIRED' }); // 5 minutes later
    for (const m of [id, other]) await nothingGiven(m);
  });

  it('five wrong codes end that code', async () => {
    await makeOffer();
    const id = await business();
    await send(id);
    for (let i = 0; i < 4; i += 1) await expect(go(id, { code: '111111' })).rejects.toMatchObject({ code: 'CODE_INCORRECT' });
    await expect(go(id, { code: '111111' })).rejects.toMatchObject({ code: 'CODE_EXPIRED' });
    await expect(go(id)).rejects.toMatchObject({ code: 'CODE_EXPIRED' });
    await nothingGiven(id);
  });

  it('a code for one number does not work once the registered number is another', async () => {
    await makeOffer();
    const id = await business();
    await send(id);
    await Account.collection.updateOne({ _id: id }, { $set: { phone: '+919700000001' } });
    await expect(go(id)).rejects.toMatchObject({ code: 'CODE_EXPIRED' });
    await nothingGiven(id);
  });

  it('saves nothing at all when any part fails, and the same code then still works', async () => {
    await makeOffer();
    const id = await business();
    await send(id);
    const broken = jest.spyOn(LuckyDrawLedger, 'create').mockRejectedValueOnce(new Error('disk full'));
    await expect(go(id)).rejects.toThrow('disk full');
    broken.mockRestore();
    await nothingGiven(id);
    expect(await go(id)).toMatchObject({ state: 'active', free: { left: 100 } });
  });

  it('one resend a minute and five codes an hour; says so when WhatsApp fails', async () => {
    await makeOffer();
    const id = await business();
    const at = (s) => new Date(IN_OFFER.getTime() + s * 1000);
    // The wait is counted from when the code was saved.
    const age = (s) => AccountCode.collection.updateMany({ accountId: id }, { $set: { createdAt: at(s) } });
    await send(id);
    await age(0);
    await expect(send(id, at(20))).rejects.toMatchObject({ statusCode: 429, code: 'CODE_JUST_SENT', details: { resendInSeconds: 40 }, message: expect.stringMatching(/40 seconds/) });
    for (let i = 1; i <= 4; i += 1) {
      await send(id, at(i * 61));
      await age(i * 61);
    }
    await expect(send(id, at(5 * 61))).rejects.toMatchObject({ statusCode: 429 });

    const other = await business();
    voixt.failSend = 1;
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(send(other)).rejects.toMatchObject({ code: 'CODE_NOT_SENT', statusCode: 409 });
    expect(JSON.stringify(errors.mock.calls)).not.toContain(CODE);
    errors.mockRestore();
    expect(await AccountCode.countDocuments({ accountId: other })).toBe(0);
  });
});

describe('who can activate', () => {
  it('needs a plan, a number and an offer', async () => {
    const noPlan = await business({ plan: null });
    expect((await addonStatus(noPlan, IN_OFFER)).state).toBe('unavailable');
    await makeOffer();
    expect((await addonStatus(noPlan, IN_OFFER)).state).toBe('no_plan');
    await expect(send(noPlan)).rejects.toMatchObject({ code: 'NO_PLAN' });
    for (const phone of [null, '', '12345']) {
      const id = await business({ phone });
      expect((await addonStatus(id, IN_OFFER)).phone).toBeNull();
      await expect(send(id)).rejects.toMatchObject({ code: 'NO_PHONE' });
    }
    expect(voixt.sent).toHaveLength(0);
  });

  it('retailers on Smart from before the offer have no limit until their year ends, then can activate', async () => {
    await makeOffer();
    const old = await business({ plan: { planType: 'SMART', unlimitedScratches: { grantedAt: ist('2026-03-01T10:00:00'), validUntil: ist('2027-03-01T10:00:00') } } });
    expect(await addonStatus(old, IN_OFFER)).toMatchObject({ state: 'unlimited', until: ist('2027-03-01T10:00:00') });
    await expect(send(old)).rejects.toMatchObject({ code: 'NOT_NEEDED' });
    expect((await addonStatus(old, ist('2027-03-02T10:00:00'))).state).toBe('eligible');
    expect((await addonStatus(old, ist('2027-04-02T10:00:00'))).state).toBe('offer_closed');

    // Without dates saved: a year from the purchase.
    const bare = await business({ plan: { planType: 'SMART', purchaseDate: ist('2026-06-01T10:00:00') } });
    expect((await addonStatus(bare, IN_OFFER)).until).toEqual(new Date(ist('2026-06-01T10:00:00').getTime() + 365 * 86400000));

    // Bought, renewed or upgraded once the offer has opened: the add-on, like everyone else.
    const fresh = await business({ plan: { planType: 'SMART', purchaseDate: ist('2027-01-15T10:00:00') } });
    const renewed = await business({ plan: { planType: 'SMART', purchaseDate: ist('2026-01-15T10:00:00'), unlimitedScratches: { grantedAt: ist('2027-01-15T10:00:00'), validUntil: ist('2028-01-15T10:00:00') } } });
    for (const id of [fresh, renewed]) expect((await addonStatus(id, IN_OFFER)).state).toBe('eligible');
  });

  it('shows a price only when every part of it is approved', async () => {
    const offer = await makeOffer({ pricing: { ratePaise: 200, taxPercent: 18, quantities: [100, 500] } });
    const id = await business();
    expect((await addonStatus(id, IN_OFFER)).pricing).toBeNull();
    await LuckyDrawOffer.updateOne({ _id: offer._id }, { $set: { 'pricing.paidDays': 365 } });
    expect((await addonStatus(id, IN_OFFER)).pricing).toEqual({ ratePaise: 200, taxPercent: 18, quantities: [100, 500], paidDays: 365 });
  });
});

describe('the routes', () => {
  const post = (body, cookie = '') => new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  const json = async (res) => ({ status: res.status, ...(await res.json()) });
  // The routes use the real clock, so this offer is open today.
  const openNow = () => makeOffer({ opensAt: new Date(Date.now() - 86400000), closesAt: new Date(Date.now() + 86400000) });
  const as = (_id, role = 'Merchant') => requireAuth.mockResolvedValue({ account: { _id, role }, error: null });

  it('go from banner to activated in one browser, ignoring a number the browser sends', async () => {
    await openNow();
    const id = await business({ phone: '9812345210' });
    as(id);
    expect((await json(await readAddon())).data.state).toBe('eligible');
    const sent = await sendCode(post({ phone: '9999999999' }));
    expect(voixt.sent.at(-1).to).toBe('+919812345210');
    const cookie = sent.headers.get('set-cookie');
    expect(cookie).toMatch(/sx_code_sid=[a-f0-9]{48}; Path=\/api; HttpOnly; SameSite=Lax/);
    const body = await json(sent);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`9812345210|9999999999|${CODE}`));

    expect(await json(await activate(post({ code: CODE, acceptTerms: true })))).toMatchObject({ status: 400, code: 'CODE_EXPIRED' });
    expect(await json(await activate(post({ code: CODE, acceptTerms: true }, cookie.split(';')[0])))).toMatchObject({ status: 200, data: { state: 'active', free: { left: 100 } } });
    expect((await json(await readAddon())).data).toMatchObject({ state: 'active' });
  });

  it('are for the business owner only', async () => {
    await openNow();
    const id = await business();
    for (const role of ['Manager', 'Store_Manager', 'Store_Staff', 'Distributor']) {
      as(id, role);
      for (const call of [() => readAddon(), () => sendCode(post({})), () => activate(post({ code: CODE, acceptTerms: true }))]) expect((await call()).status).toBe(403);
    }
    await nothingGiven(id);
    expect(voixt.sent).toHaveLength(0);
  });
});

describe('changing the mobile number in Settings', () => {
  const put = (body, cookie = '') => new Request('http://localhost/x', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  const json = async (res) => ({ status: res.status, ...(await res.json()) });
  const signedIn = async (id) => {
    const account = await Account.findById(id).lean();
    getLoginToken.mockResolvedValue(account);
    requireAuth.mockResolvedValue({ account, error: null });
  };

  it('needs the code sent to the new number, which is then the verified one', async () => {
    const id = await business({ phone: '+919812345210' });
    await signedIn(id);
    expect(await json(await saveProfile(put({ name: 'New name', phone: '9700000002' })))).toMatchObject({ status: 409, code: 'PHONE_CODE_REQUIRED' });
    // Nothing of that save happened.
    expect(await Account.findById(id).lean()).toMatchObject({ name: 'Test_Store', phone: '+919812345210' });

    const sent = await phoneCode(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ phone: '9700000002' }) }));
    expect(voixt.sent.at(-1).to).toBe('+919700000002');
    const cookie = sent.headers.get('set-cookie').split(';')[0];
    expect(await json(await saveProfile(put({ phone: '9700000002', phoneCode: '111111' }, cookie)))).toMatchObject({ status: 400, code: 'CODE_INCORRECT' });
    // The code was for that number only.
    expect(await json(await saveProfile(put({ phone: '9700000003', phoneCode: CODE }, cookie)))).toMatchObject({ status: 400, code: 'CODE_EXPIRED' });
    expect((await saveProfile(put({ name: 'New name', phone: '9700000002', phoneCode: CODE }, cookie))).status).toBe(200);
    expect(await Account.findById(id).lean()).toMatchObject({ name: 'New name', phone: '+919700000002', isPhoneVerified: true });
    // Used up.
    await signedIn(id);
    expect(await json(await saveProfile(put({ phone: '9700000004', phoneCode: CODE }, cookie)))).toMatchObject({ status: 400 });
  });

  it('saves everything else, and the same number written another way, without a code', async () => {
    const id = await business({ phone: '9812345210' });
    await signedIn(id);
    expect((await saveProfile(put({ name: 'Other', phone: '+91 98123 45210' }))).status).toBe(200);
    expect(await Account.findById(id).lean()).toMatchObject({ name: 'Other', phone: '9812345210', isPhoneVerified: false });
    expect(await json(await saveProfile(put({ phone: '123' })))).toMatchObject({ status: 400 });
    expect(voixt.sent).toHaveLength(0);
  });
});
