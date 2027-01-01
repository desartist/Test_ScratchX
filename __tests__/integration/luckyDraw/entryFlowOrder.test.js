/**
 * The Lucky Draw customer flow order: mobile → the WhatsApp code (…/otp/verify) → name, email +
 * consent → ticket, and "Welcome back" (a phone that verified the customer for this shop in the
 * last 30 days enters without a code). Through the real routes.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import { encodeToken, rememberToken } from '@/lib/luckyDraw/tokens';
import { POST as sendOtp } from '@/app/api/customer/lucky-draw/otp/route';
import { POST as verifyCode } from '@/app/api/customer/lucky-draw/otp/verify/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { POST as forget } from '@/app/api/customer/lucky-draw/forget/route';
import { GET as getCampaign } from '@/app/api/customer/lucky-draw/campaigns/[id]/route';
import { createCampaign, createOpenDraw, newId } from '../../helpers/luckyDrawFixtures';
import { postAs, verifiedAccess } from '../../helpers/luckyDrawQr';
import { voixt, useFakeVoixt, CODE } from '../../helpers/fakeVoixt';

beforeAll(async () => {
  await Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), RateLimitBucket.init()]);
});
useFakeVoixt();

const json = async (res) => ({ status: res.status, ...(await res.json()) });
const rememberCookieOf = (res) => (res.headers.get('set-cookie') || '').match(/ld_me=([^;]*)/)?.[1];
const withCookies = (...parts) => parts.filter(Boolean).join('; ');
const readCampaign = (campaign, cookie) =>
  getCampaign(new Request(`http://localhost/api/customer/lucky-draw/campaigns/${campaign._id}`, { headers: cookie ? { cookie } : {} }), {
    params: Promise.resolve({ id: String(campaign._id) }),
  });

const MOBILE = '9812345659';
const EMAIL = 'rahul@example.com';

/** Steps 1–2 for one QR scan: mobile → code → the verified proof. `base` then carries the email for step 3. */
async function verifiedContact(campaign, { mobile = MOBILE, email = EMAIL } = {}) {
  const access = await verifiedAccess(campaign);
  const base = { campaignId: String(campaign._id), accessToken: access.accessToken, customerMobile: mobile };
  expect((await sendOtp(postAs('/x', base, { cookie: access.cookie }))).status).toBe(200);
  const checked = await json(await verifyCode(postAs('/x', { ...base, code: CODE }, { cookie: access.cookie })));
  return { access, base: { ...base, customerEmail: email }, checked };
}

it('mobile → code → name, email + consent: the entry needs no code once the number is verified', async () => {
  const campaign = await createCampaign();
  await createOpenDraw(campaign);
  const { access, base, checked } = await verifiedContact(campaign);
  expect(checked.status).toBe(200);
  expect(checked.data).toMatchObject({ maskedMobile: '98••••••59' });
  expect(checked.data.verifiedToken).toBeTruthy();

  // Step 3: name, email + consent with the proof — no code.
  const res = await participate(postAs('/x', { ...base, customerName: 'Rahul Sharma', consent: true, verifiedToken: checked.data.verifiedToken }, { cookie: access.cookie }));
  const body = await json(res);
  expect(body.status).toBe(201);
  expect(body.data.entryCode).toMatch(/^SX-/); // random ticket numbers, as before
  const entry = await LuckyDrawEntry.findOne({ campaignId: campaign._id }).lean();
  expect(entry).toMatchObject({ customerName: 'Rahul Sharma', customerPhone: MOBILE, customerEmail: EMAIL, mobileVerified: true, emailVerified: false });
  // …and the phone now remembers the customer for 30 days.
  expect(res.headers.get('set-cookie')).toMatch(/ld_me=[^;]+; Path=\/api\/customer\/lucky-draw; HttpOnly; SameSite=Lax; Max-Age=2592000/);
});

it('a wrong code is refused, and the proof only works for its own number, draw and phone', async () => {
  const campaign = await createCampaign();
  await createOpenDraw(campaign);
  const access = await verifiedAccess(campaign);
  const base = { campaignId: String(campaign._id), accessToken: access.accessToken, customerMobile: MOBILE };
  await sendOtp(postAs('/x', base, { cookie: access.cookie }));
  const wrong = '654321';
  expect(await json(await verifyCode(postAs('/x', { ...base, code: wrong }, { cookie: access.cookie })))).toMatchObject({ status: 400, code: 'OTP_INVALID' });
  const ok = await json(await verifyCode(postAs('/x', { ...base, code: CODE }, { cookie: access.cookie })));
  const proof = ok.data.verifiedToken;

  const enter = (extra, cookie = access.cookie) =>
    participate(postAs('/x', { ...base, customerName: 'Rahul Sharma', consent: true, verifiedToken: proof, ...extra }, { cookie })).then(json);
  expect(await enter({ customerMobile: '9800000001' })).toMatchObject({ status: 401, code: 'VERIFY_AGAIN' }); // another number
  expect(await enter({ verifiedToken: encodeToken({ k: 'v', c: String(campaign._id), p: MOBILE, h: 'x', exp: Date.now() + 60000 }).replace(/.$/, 'A') })).toMatchObject({ status: 401, code: 'VERIFY_AGAIN' });
  // Another phone's session (its own QR scan) can't use this phone's proof.
  const other = await verifiedAccess(campaign);
  expect(await enter({ accessToken: other.accessToken }, other.cookie)).toMatchObject({ status: 401, code: 'VERIFY_AGAIN' });
  expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(0);
});

it('the email in step 3 is optional; a wrong one is refused without losing the code or the scan', async () => {
  const campaign = await createCampaign();
  await createOpenDraw(campaign);
  const { access, base, checked } = await verifiedContact(campaign);
  const enter = (customerEmail) =>
    participate(postAs('/x', { ...base, customerName: 'Rahul Sharma', consent: true, verifiedToken: checked.data.verifiedToken, customerEmail }, { cookie: access.cookie })).then(json);
  expect(await enter('rahul@')).toMatchObject({ status: 400, error: expect.stringMatching(/email/) });
  expect((await enter('')).status).toBe(201);
  expect((await LuckyDrawEntry.findOne({ campaignId: campaign._id }).lean()).customerEmail).toBeNull();
});

it('"Welcome back": the remembered customer and their ticket show for this shop only, and enter without a code', async () => {
  const merchantId = newId();
  const first = await createCampaign({ merchantId });
  await createOpenDraw(first);
  const { access, base, checked } = await verifiedContact(first);
  const entered = await participate(postAs('/x', { ...base, customerName: 'Rahul Sharma', consent: true, verifiedToken: checked.data.verifiedToken }, { cookie: access.cookie }));
  const me = `ld_me=${rememberCookieOf(entered)}`;
  const ticket = (await entered.json()).data.entryCode;

  // The draw page now knows them (first name + masked mobile only) and shows their ticket.
  const page = await json(await readCampaign(first, me));
  expect(page.data.rememberedCustomer).toEqual({ name: 'Rahul Sharma', maskedMobile: '98••••••59' });
  expect(page.data.myEntry).toMatchObject({ entryCode: ticket, customerName: 'Rahul Sharma', totalEntries: 1 });
  expect(JSON.stringify(page.data)).not.toContain(MOBILE);
  expect(JSON.stringify(page.data)).not.toContain(EMAIL);

  // Another shop's draw doesn't see them.
  const elsewhere = await createCampaign();
  const other = await json(await readCampaign(elsewhere, me));
  expect(other.data.rememberedCustomer).toBeNull();
  expect(other.data.myEntry).toBeNull();

  // Same shop, a one-entry-per-bill draw: a new QR scan, then just consent (and the bill) — no code.
  const second = await createCampaign({ merchantId, entryRule: 'one_per_bill', minBillAmount: 500 });
  await createOpenDraw(second);
  const scan = await verifiedAccess(second);
  const codesBefore = voixt.sent.length;
  const again = await json(await participate(postAs('/x', {
    campaignId: String(second._id), accessToken: scan.accessToken, remembered: true, consent: true, billAmount: 1200,
  }, { cookie: withCookies(scan.cookie, me) })));
  expect(again.status).toBe(201);
  expect(voixt.sent).toHaveLength(codesBefore);
  expect(await LuckyDrawEntry.findOne({ campaignId: second._id }).lean()).toMatchObject({
    customerPhone: MOBILE, customerEmail: EMAIL, customerName: 'Rahul Sharma', billAmount: 1200, mobileVerified: true, emailVerified: false,
  });

  // Without the cookie (or for another shop), "remembered" is refused.
  const noCookie = await verifiedAccess(second);
  expect(await json(await participate(postAs('/x', { campaignId: String(second._id), accessToken: noCookie.accessToken, remembered: true, consent: true, billAmount: 900 }, { cookie: noCookie.cookie }))))
    .toMatchObject({ status: 401, code: 'VERIFY_AGAIN' });
  const forged = `ld_me=${rememberToken({ merchantId: newId(), phone: MOBILE, email: EMAIL, name: 'X' })}`;
  const scan2 = await verifiedAccess(second);
  expect(await json(await participate(postAs('/x', { campaignId: String(second._id), accessToken: scan2.accessToken, remembered: true, consent: true, billAmount: 900 }, { cookie: withCookies(scan2.cookie, forged) }))))
    .toMatchObject({ status: 401, code: 'VERIFY_AGAIN' });
});

it('"Not you?" makes the phone forget the customer', async () => {
  const res = await forget(postAs('/api/customer/lucky-draw/forget', {}));
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toMatch(/^ld_me=; Path=\/api\/customer\/lucky-draw; HttpOnly; SameSite=Lax; Max-Age=0/);
});
