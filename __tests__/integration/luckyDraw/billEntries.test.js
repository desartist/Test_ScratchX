jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawOtp from '@/models/luckyDrawOtpModel';
import RateLimitBucket from '@/models/rateLimitBucketModel';
import { sendEmail } from '@/lib/services/luckyDraw/notifier';
import { POST as sendOtp } from '@/app/api/customer/lucky-draw/otp/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { createCampaign } from '../../helpers/luckyDrawFixtures';
import { postAs, verifiedAccess } from '../../helpers/luckyDrawQr';
import { useFakeVoixt, CODE } from '../../helpers/fakeVoixt';

beforeAll(async () => {
  await Promise.all([LuckyDraw.init(), LuckyDrawEntry.init(), RateLimitBucket.init()]);
});
useFakeVoixt();

const json = async (res) => ({ status: res.status, ...(await res.json()) });
const perBillCampaign = (overrides = {}) => createCampaign({ entryRule: 'one_per_bill', minBillAmount: 500, ...overrides });
const customer = { customerName: 'Asha Verma', customerMobile: '9876543210', customerEmail: 'asha@example.com' };

/** A full QR entry: scan (QR check), code, then the form. */
async function scanAndEnter(campaign, extra = {}) {
  const access = await verifiedAccess(campaign);
  await sendOtp(postAs('/x', { campaignId: String(campaign._id), accessToken: access.accessToken, customerMobile: customer.customerMobile, customerEmail: customer.customerEmail }, { cookie: access.cookie }));
  const body = { campaignId: String(campaign._id), accessToken: access.accessToken, ...customer, consent: true, otp: CODE, ...extra };
  return { access, body, res: await json(await participate(postAs('/x', body, { cookie: access.cookie }))) };
}

describe('one entry per bill (QR)', () => {
  it('needs a bill amount of at least the minimum, checked before the code is used up', async () => {
    const campaign = await perBillCampaign();
    const { access, body, res } = await scanAndEnter(campaign);
    expect(res).toMatchObject({ status: 400, error: 'Enter the bill amount' });

    const low = await json(await participate(postAs('/x', { ...body, billAmount: 200 }, { cookie: access.cookie })));
    expect(low).toMatchObject({ status: 400, error: expect.stringMatching(/₹500 or more/) });

    // The same code and QR check still work once the amount is right.
    const ok = await json(await participate(postAs('/x', { ...body, billAmount: 1500 }, { cookie: access.cookie })));
    expect(ok.status).toBe(201);
    expect(ok.data).toMatchObject({ billAmount: 1500, totalEntries: 1 });
    expect(ok.data).not.toHaveProperty('continueToken');
    expect(await LuckyDrawEntry.findOne({ campaignId: campaign._id }).lean()).toMatchObject({ billAmount: 1500, mobileVerified: true, emailVerified: false });
  });

  it('adds the next bill only through a new scan and a new code', async () => {
    const campaign = await perBillCampaign();
    const first = await scanAndEnter(campaign, { billAmount: 1500 });
    expect(first.res.status).toBe(201);

    // The used code and QR check can't make a second entry.
    const reused = await json(await participate(postAs('/x', { ...first.body, billAmount: 2200 }, { cookie: first.access.cookie })));
    expect(reused.status).toBeGreaterThanOrEqual(400);
    expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(1);

    // Shopping again: scan the QR again, get a new code (past the resend wait), enter the new bill.
    await LuckyDrawOtp.deleteMany({});
    const second = await scanAndEnter(campaign, { billAmount: 2200 });
    expect(second.res).toMatchObject({ status: 201, data: { billAmount: 2200, totalEntries: 2 } });
    expect(second.res.data.entryCode).not.toBe(first.res.data.entryCode);

    const entries = await LuckyDrawEntry.find({ campaignId: campaign._id }).sort({ entryNumber: 1 }).lean();
    expect(entries.map((e) => e.billAmount)).toEqual([1500, 2200]);
  });

  it('emails every entry its own ticket, however soon after the last one, and keeps the outcome on the entry', async () => {
    sendEmail.mockClear();
    const campaign = await perBillCampaign();
    const codes = [];
    for (const billAmount of [1500, 2200, 900]) {
      await LuckyDrawOtp.deleteMany({}); // past the code's resend wait
      const { res } = await scanAndEnter(campaign, { billAmount });
      expect(res).toMatchObject({ status: 201, data: { emailSent: true } });
      codes.push(res.data.entryCode);
    }
    expect(sendEmail.mock.calls.map(([to, template, data]) => [to, template, data.entryCode, data.billAmount])).toEqual([
      [customer.customerEmail, 'luckyDrawEntry', codes[0], 1500],
      [customer.customerEmail, 'luckyDrawEntry', codes[1], 2200],
      [customer.customerEmail, 'luckyDrawEntry', codes[2], 900],
    ]);
    expect(sendEmail.mock.calls[0][2].ticketCount).toBeUndefined();
    expect(sendEmail.mock.calls[2][2]).toMatchObject({ ticketCount: 3, tickets: [...codes].reverse() });

    // No email given: nothing sent. A failed email: the entry stands and says so.
    await LuckyDrawOtp.deleteMany({});
    expect((await scanAndEnter(campaign, { billAmount: 700, customerEmail: '' })).res).toMatchObject({ status: 201, data: { emailSent: false } });
    expect(sendEmail).toHaveBeenCalledTimes(3);
    await LuckyDrawOtp.deleteMany({});
    sendEmail.mockResolvedValueOnce({ success: false, error: 'mailbox full' });
    expect((await scanAndEnter(campaign, { billAmount: 800 })).res).toMatchObject({ status: 201, data: { emailSent: false } });
    const entries = await LuckyDrawEntry.find({ campaignId: campaign._id }).sort({ entryNumber: 1 }).lean();
    expect(entries.map((e) => e.ticketEmail?.status)).toEqual(['sent', 'sent', 'sent', undefined, 'failed']);
  });

  it('keeps one entry per customer, with no bill amount, for the other draws', async () => {
    const campaign = await createCampaign();
    const { res } = await scanAndEnter(campaign);
    expect(res.status).toBe(201);
    expect(res.data.billAmount).toBeNull();
  });
});
