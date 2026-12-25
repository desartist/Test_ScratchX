/**
 * Retailer social links: set by the retailer in Settings → Social Media
 * (PUT /api/settings/social-links) and shown to their customers on the
 * Instant Win reward screens (GET /api/customer/participation/[id] → socialLinks).
 * Links are public, so only https pages on each platform's own site are kept.
 */
const mongoose = require('mongoose');

jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn(async () => {}) }));
const mockAuth = { account: null };
jest.mock('@/lib/auth', () => ({
  getLoginToken: jest.fn(async () => mockAuth.account),
  requireAuth: jest.fn(async () => ({ account: mockAuth.account, error: null })),
}));
jest.mock('@/lib/services/auditLogService', () => ({ logAction: jest.fn(async () => {}) }));

const { normalizeSocialLink, normalizeSocialLinks, toSocialLinkList } = require('@/lib/brandLinks');
const socialRoute = require('@/app/api/settings/social-links/route');
const participate = require('@/app/api/customer/participate/route');
const participationRoute = require('@/app/api/customer/participation/[participationId]/route');
const { logAction } = require('@/lib/services/auditLogService');
const Account = require('@/models/accountModel').default;
const Range = require('@/models/rangeModel').default;
const Campaign = require('@/models/campaignModel').default;
const Store = require('@/models/storeModel').default;

describe('normalizeSocialLink', () => {
  test.each([
    ['instagram', 'https://instagram.com/jinam.mobile', 'https://instagram.com/jinam.mobile'],
    ['instagram', 'instagram.com/jinam.mobile', 'https://instagram.com/jinam.mobile'],
    ['instagram', '  www.instagram.com/jinam.mobile/  ', 'https://www.instagram.com/jinam.mobile/'],
    ['youtube', 'http://youtube.com/@jinam', 'https://youtube.com/@jinam'],
    ['youtube', 'https://youtu.be/abc123', 'https://youtu.be/abc123'],
    ['facebook', 'https://m.facebook.com/jinam', 'https://m.facebook.com/jinam'],
  ])('%s %p → %p', (platform, input, expected) => {
    expect(normalizeSocialLink(platform, input)).toEqual({ value: expected });
  });

  test('blank is allowed and stored as null', () => {
    expect(normalizeSocialLink('facebook', '   ')).toEqual({ value: null });
    expect(normalizeSocialLink('facebook', undefined)).toEqual({ value: null });
  });

  test.each([
    ['instagram', 'https://evil.example/instagram.com/x'], // other site
    ['instagram', 'https://instagram.com.evil.example/x'], // look-alike host
    ['instagram', 'https://facebook.com/jinam'],          // wrong platform
    ['instagram', 'https://instagram.com/'],              // no page
    ['instagram', 'javascript:alert(1)'],                 // not a web link
    ['youtube', 'https://user:pw@youtube.com/@x'],        // credentials in URL
    ['facebook', 'not a link at all'],
  ])('%s %p is refused', (platform, input) => {
    expect(normalizeSocialLink(platform, input).error).toEqual(expect.any(String));
  });

  test('toSocialLinkList keeps valid links only, in a fixed order', () => {
    expect(toSocialLinkList({
      facebook: 'https://facebook.com/jinam',
      youtube: 'https://evil.example/x',
      instagram: 'instagram.com/jinam',
    })).toEqual([
      { id: 'instagram', label: 'Follow on Instagram', href: 'https://instagram.com/jinam' },
      { id: 'facebook', label: 'Follow on Facebook', href: 'https://facebook.com/jinam' },
    ]);
    expect(toSocialLinkList(null)).toEqual([]);
  });

  test('normalizeSocialLinks reports the first bad field', () => {
    expect(normalizeSocialLinks({ instagram: 'instagram.com/a', youtube: 'https://x.example/y' }))
      .toEqual({ error: expect.stringContaining('YouTube'), field: 'youtube' });
  });
});

async function makeMerchant(extra = {}) {
  const merchant = await Account.create({
    name: 'Jinam', email: `m${new mongoose.Types.ObjectId()}@example.com`,
    role: 'Merchant', status: 'active', ...extra,
  });
  return merchant;
}
const put = async (body) => {
  const res = await socialRoute.PUT({ json: async () => body, headers: { get: () => null } });
  return { status: res.status, body: await res.json() };
};

describe('Settings → Social Media API', () => {
  test('a retailer saves links; they are normalised, stored and audited', async () => {
    const merchant = await makeMerchant();
    mockAuth.account = merchant.toObject();

    const { status, body } = await put({ instagram: 'instagram.com/jinam', youtube: '', facebook: 'https://facebook.com/jinam' });
    expect(status).toBe(200);
    expect(body.socialLinks).toEqual({ instagram: 'https://instagram.com/jinam', youtube: null, facebook: 'https://facebook.com/jinam' });

    const saved = await Account.findById(merchant._id).lean();
    expect(saved.socialLinks).toMatchObject({ instagram: 'https://instagram.com/jinam', youtube: null, facebook: 'https://facebook.com/jinam' });
    expect(logAction).toHaveBeenCalledWith(merchant._id, 'SOCIAL_LINKS_UPDATE', expect.objectContaining({
      metadata: { instagram: true, youtube: false, facebook: true },
    }));

    // GET reads the database, not the (briefly cached) login account
    const get = await (await socialRoute.GET()).json();
    expect(get.socialLinks.instagram).toBe('https://instagram.com/jinam');
  });

  test('a wholesaler (also a Merchant account) saves links the same way', async () => {
    const wholesaler = await makeMerchant({ profile: { businessModel: 'Wholesale' } });
    mockAuth.account = wholesaler.toObject();

    const { status, body } = await put({ facebook: 'facebook.com/patelwholesale' });
    expect(status).toBe(200);
    expect(body.socialLinks.facebook).toBe('https://facebook.com/patelwholesale');
    expect((await Account.findById(wholesaler._id).lean()).socialLinks.facebook).toBe('https://facebook.com/patelwholesale');
  });

  test('a link to another site is refused with the field, and nothing is saved', async () => {
    const merchant = await makeMerchant({ socialLinks: { instagram: 'https://instagram.com/old' } });
    mockAuth.account = merchant.toObject();

    const { status, body } = await put({ instagram: 'https://phish.example/login' });
    expect(status).toBe(400);
    expect(body.field).toBe('instagram');
    expect((await Account.findById(merchant._id).lean()).socialLinks.instagram).toBe('https://instagram.com/old');
  });

  test('only the business owner can set them; signed-out is 401', async () => {
    mockAuth.account = { _id: new mongoose.Types.ObjectId(), role: 'Store_Manager' };
    expect((await put({ instagram: 'instagram.com/x' })).status).toBe(403);
    mockAuth.account = null;
    expect((await put({ instagram: 'instagram.com/x' })).status).toBe(401);
  });
});

describe('Reward screen data', () => {
  const LAT = 19.076;
  const LNG = 72.8479;

  test("the participation includes the retailer's checked social links", async () => {
    const merchant = await makeMerchant({
      socialLinks: { instagram: 'https://instagram.com/jinam', youtube: 'https://evil.example/x', facebook: null },
    });
    const store = await Store.create(global.createMockStore(merchant._id, { latitude: LAT, longitude: LNG }));
    const campaign = await Campaign.create({
      merchantId: merchant._id,
      campaignName: 'Festival',
      startDate: new Date(Date.now() - 86400000),
      endDate: new Date(Date.now() + 86400000),
      status: 'active',
      displayCoupons: 6,
      allocated_scratch_cards: 10, used_scratch_cards: 0, remaining_scratch_cards: 10,
      assignedStores: [{
        storeId: store._id, storeName: store.store_name, storeCode: store.store_code,
        address: '1 Main St', city: 'Mumbai', state: 'MH', pincode: '400001',
        contactPerson: 'Asha', contactNumber: '9876543210', latitude: LAT, longitude: LNG,
        allocated_scratch_cards: 10, assignedBy: merchant._id, status: 'active',
      }],
    });
    const range = await Range.create({
      campaignId: campaign._id, minAmount: 1, maxAmount: 499,
      rewards: [{ rewardId: 'a', type: 'flat', value: 50, isActive: true, quantityEnabled: false, redeemedQuantity: 0 }],
    });

    const playRes = await participate.POST({
      json: async () => ({
        campaignId: String(campaign._id), rangeId: String(range._id), billAmount: 0,
        customerLatitude: LAT, customerLongitude: LNG, customerConsent: true,
        verifiedStore: { storeId: String(store._id), storeName: store.store_name, latitude: LAT, longitude: LNG },
      }),
      headers: { get: () => null },
    });
    const play = await playRes.json();
    expect(play.success).toBe(true);
    const participationId = play.data.participationId || play.data.participation._id;

    const res = await participationRoute.GET(
      { headers: { get: () => null } },
      { params: Promise.resolve({ participationId: String(participationId) }) },
    );
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.socialLinks).toEqual([
      { id: 'instagram', label: 'Follow on Instagram', href: 'https://instagram.com/jinam' },
    ]);
  });
});
