jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }) };
});

import Account from '@/models/accountModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { sendSms } from '@/lib/services/luckyDraw/notifier';
import { DATE_CHANGE_NOTICE } from '@/lib/luckyDraw/constants';
import { GET as getCampaignInfo } from '@/app/api/customer/lucky-draw/campaigns/[id]/route';
import { POST as participate } from '@/app/api/customer/lucky-draw/participate/route';
import { POST as entryStatus } from '@/app/api/customer/lucky-draw/status/route';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { campaignData, createCampaign, createOpenDraw, newId, DAY } from '../../helpers/luckyDrawFixtures';
import { postAs, verifiedAccess } from '../../helpers/luckyDrawQr';

beforeAll(() => LuckyDraw.init());
beforeEach(() => sendSms.mockClear());

const post = (url, body) =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const entryBody = (campaign, overrides = {}) => ({
  campaignId: String(campaign._id),
  customerName: 'Asha Verma',
  customerMobile: '9876543210',
  customerEmail: 'asha@example.com',
  billAmount: 1200,
  consent: true,
  latitude: 19.0772,
  longitude: 72.8785,
  ...overrides,
});

describe('GET /api/customer/lucky-draw/campaigns/:id', () => {
  it('returns what a customer needs, and nothing internal', async () => {
    const campaign = await createCampaign();
    await createOpenDraw(campaign);

    const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(campaign._id) }) });
    const { data } = await res.json();

    expect(res.status).toBe(200);
    expect(data).toMatchObject({
      name: campaign.name,
      isOpen: true,
      requiresLocation: false,
      entryRule: 'one_per_customer',
      notice: DATE_CHANGE_NOTICE,
      prizes: [
        { rank: 1, prizeDescription: 'Smart TV' },
        { rank: 2, prizeDescription: 'Mixer Grinder' },
      ],
      // The store id is public: a store's own QR carries it as ?store=.
      stores: [{ storeId: String(campaign.assignedStores[0].storeId), storeName: 'Main Store', city: 'Mumbai' }],
    });
    expect(data.drawDate).toBeTruthy();
    const text = JSON.stringify(data);
    expect(text).not.toContain(String(campaign.merchantId));
  });

  it('says how the draw runs, the minimum bill and the prize levels', async () => {
    const campaign = await createCampaign({ drawType: 'live_online', minBillAmount: 1000 });
    const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(campaign._id) }) });
    const { data } = await res.json();
    expect(data).toMatchObject({ drawType: 'live_online', takesQrEntries: true, minBillAmount: 1000 });
    expect(data.prizes).toEqual([
      { rank: 1, level: 'Grand Prize', prizeDescription: 'Smart TV', prizeValue: 30000, quantity: 1, imageUrl: null },
      { rank: 2, level: 'Second Prize', prizeDescription: 'Mixer Grinder', prizeValue: 3000, quantity: 1, imageUrl: null },
    ]);
    for (const key of ['entryTiers', 'prizeMode', 'revealMode', 'maxEntriesPerCustomerPerPeriod']) expect(data).not.toHaveProperty(key);
  });

  it('says every draw type, physical included, takes QR entries', async () => {
    const campaign = await createCampaign({ drawType: 'physical' });
    const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(campaign._id) }) });
    expect((await res.json()).data.takesQrEntries).toBe(true);
  });

  it('marks paused or ended campaigns as not open', async () => {
    const campaign = await createCampaign({ status: 'paused' });
    const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(campaign._id) }) });
    expect((await res.json()).data.isOpen).toBe(false);
  });

  it('does not require GPS for wholesale merchants', async () => {
    const campaign = await createCampaign();
    await Account.collection.insertOne({ _id: campaign.merchantId, role: 'Merchant', profile: { businessModel: 'Wholesale' } });
    const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(campaign._id) }) });
    expect((await res.json()).data.requiresLocation).toBe(false);
  });

  it('answers 404 for unknown and malformed ids', async () => {
    for (const id of [String(newId()), 'nope']) {
      const res = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(404);
    }
  });
});

describe('POST /api/customer/lucky-draw/participate', () => {
  // A QR entry needs the access token from /verify, in the same browser session (cookie).
  async function enter(campaign, overrides = {}, { index = 0 } = {}) {
    const { accessToken, cookie } = await verifiedAccess(campaign, { index });
    return participate(postAs('/api/customer/lucky-draw/participate', { ...entryBody(campaign), accessToken, ...overrides }, { cookie }));
  }

  it('records the entry, texts a confirmation with the notice, and returns the entry id and store', async () => {
    const campaign = await createCampaign();

    const res = await enter(campaign);
    const { data } = await res.json();

    expect(res.status).toBe(201);
    expect(data).toMatchObject({ entryNumber: 1, totalEntries: 1, campaignName: campaign.name, customerName: 'Asha Verma', storeName: 'Main Store', confirmationSent: true });
    expect(data.entryCode).toMatch(/^SX-2K\d{2}-\d{6}$/);
    expect(data.registeredAt).toBeTruthy();
    expect(data.notice).toBe(DATE_CHANGE_NOTICE);
    expect(data.entry).toBeUndefined();
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms.mock.calls[0][0]).toBe('9876543210');
    expect(sendSms.mock.calls[0][1]).toContain(DATE_CHANGE_NOTICE);
    const saved = await LuckyDrawEntry.findOne({ campaignId: campaign._id }).lean();
    expect(saved).toMatchObject({ verificationMode: 'dynamic_qr', status: 'eligible' });
  });

  it('answers ALREADY_REGISTERED for a second entry from the same number, at any store', async () => {
    const pune = { storeId: newId(), storeName: 'Pune', city: 'Pune', latitude: 18.52, longitude: 73.85, status: 'active' };
    const campaign = await createCampaign({ assignedStores: [...campaignData().assignedStores, pune] });
    expect((await enter(campaign)).status).toBe(201);

    const again = await enter(campaign, {}, { index: 1 });
    const body = await again.json();
    expect(again.status).toBe(409);
    expect(body).toMatchObject({ code: 'ALREADY_REGISTERED', error: 'You have already registered for this Lucky Draw. Your entry is already confirmed.' });
    expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(1);
  });

  it('still records the entry when the SMS provider fails', async () => {
    sendSms.mockRejectedValueOnce(new Error('Twilio error: down'));
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const campaign = await createCampaign();
    const res = await enter(campaign);
    expect(res.status).toBe(201);
    expect((await res.json()).data.confirmationSent).toBe(false);
    errors.mockRestore();
  });

  it('takes the store from the signed access token, never from the body', async () => {
    const pune = { storeId: newId(), storeName: 'Pune', city: 'Pune', latitude: 18.52, longitude: 73.85, status: 'active' };
    const campaign = await createCampaign({ assignedStores: [...campaignData().assignedStores, pune] });
    const res = await enter(campaign, { storeId: String(pune.storeId) }, { index: 0 });
    expect(res.status).toBe(201);
    expect((await res.json()).data.storeName).toBe('Main Store');
  });

  it.each([
    ['no consent', { consent: false }, 400],
    ['a short name', { customerName: 'A' }, 400],
    ['a bad mobile', { customerMobile: '123' }, 400],
    ['a bad email', { customerEmail: 'asha@' }, 400],
  ])('rejects %s with %i', async (_label, patch, status) => {
    const campaign = await createCampaign({ minBillAmount: 100 });
    const res = await enter(campaign, patch);
    expect(res.status).toBe(status);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it('answers 409 once the campaign closes after the QR check', async () => {
    const campaign = await createCampaign();
    const { accessToken, cookie } = await verifiedAccess(campaign);
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'paused' } });
    const res = await participate(postAs('/x', { ...entryBody(campaign), accessToken }, { cookie }));
    expect(res.status).toBe(409);
  });

  it('answers 401 SCAN_AGAIN without a QR check, from another browser, or for another campaign', async () => {
    const campaign = await createCampaign();
    const noToken = await participate(postAs('/x', entryBody(campaign)));
    expect(noToken.status).toBe(401);
    expect((await noToken.json()).code).toBe('SCAN_AGAIN');

    const { accessToken } = await verifiedAccess(campaign);
    const otherBrowser = await participate(postAs('/x', { ...entryBody(campaign), accessToken }, { cookie: `ld_sid=${'a'.repeat(48)}` }));
    expect(otherBrowser.status).toBe(401);

    const other = await createCampaign();
    const { accessToken: tokenA, cookie } = await verifiedAccess(campaign);
    const wrongCampaign = await participate(postAs('/x', { ...entryBody(other), accessToken: tokenA }, { cookie }));
    expect(wrongCampaign.status).toBe(401);
    expect(await LuckyDrawEntry.countDocuments()).toBe(0);
  });

  it('uses each QR check for one entry only', async () => {
    const campaign = await createCampaign();
    const { accessToken, cookie } = await verifiedAccess(campaign);
    expect((await participate(postAs('/x', { ...entryBody(campaign), accessToken }, { cookie }))).status).toBe(201);
    const reuse = await participate(postAs('/x', { ...entryBody(campaign, { customerMobile: '9876500000' }), accessToken }, { cookie }));
    expect(reuse.status).toBe(401);
    expect((await reuse.json()).error).toMatch(/already been used/);
  });

  it('runs the GPS check only when the owner switched it on (and never for wholesale)', async () => {
    const campaign = await createCampaign({ requireLocation: true });
    const far = await enter(campaign, { latitude: 28.6139, longitude: 77.209 });
    expect(far.status).toBe(400);
    expect((await far.json()).error).toMatch(/away from the store/);

    const near = await enter(campaign, { accuracy: 20 });
    expect(near.status).toBe(201);

    const wholesale = await createCampaign({ requireLocation: true });
    await Account.collection.insertOne({ _id: wholesale.merchantId, role: 'Merchant', profile: { businessModel: 'Wholesale' } });
    const info = await getCampaignInfo(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(wholesale._id) }) });
    expect((await info.json()).data.requiresLocation).toBe(false);
  });

  it('rejects a body that is not JSON', async () => {
    const res = await participate(new Request('http://localhost/x', { method: 'POST', body: 'nope' }));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/customer/lucky-draw/status', () => {
  it('shows the current draw date, the previous one and the customer\'s entries', async () => {
    const campaign = await createCampaign();
    const { accessToken, cookie } = await verifiedAccess(campaign);
    await participate(postAs('/x', { ...entryBody(campaign), accessToken }, { cookie }));

    const res = await entryStatus(post('/api/customer/lucky-draw/status', { campaignId: String(campaign._id), customerMobile: '9876543210' }));
    const { data } = await res.json();

    expect(res.status).toBe(200);
    expect(data).toMatchObject({ campaignName: campaign.name, totalEntries: 1, drawStatus: 'scheduled', notice: DATE_CHANGE_NOTICE });
    expect(data.drawDate).toBeTruthy();
  });

  it('never returns a claim code, even for a winner', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign, { status: 'completed' });
    await LuckyDrawWinner.create({
      drawId: draw._id,
      campaignId: campaign._id,
      merchantId: campaign.merchantId,
      rank: 1,
      entryId: newId(),
      customerName: 'Asha Verma',
      customerPhone: '9876543210',
      prizeDescription: 'Smart TV',
      claimCode: 'TOPSECR3',
      status: 'notified',
      expiresAt: new Date(Date.now() + DAY),
    });

    const res = await entryStatus(post('/x', { campaignId: String(campaign._id), customerMobile: '9876543210' }));
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(text).toContain('Smart TV');
    expect(text).not.toContain('TOPSECR3');
    expect(text.toLowerCase()).not.toContain('claimcode');
  });

  it('answers 400 for a bad mobile and 404 for an unknown campaign', async () => {
    const campaign = await createCampaign();
    expect((await entryStatus(post('/x', { campaignId: String(campaign._id), customerMobile: '123' }))).status).toBe(400);
    expect((await entryStatus(post('/x', { campaignId: String(newId()), customerMobile: '9876543210' }))).status).toBe(404);
  });
});
