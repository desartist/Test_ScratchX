/**
 * Demo Mode UI: the Merchant sidebar, the header's Exit demo button and the /demo landing page.
 * The real DashboardLayout is rendered with the demo flag off and on, so the test reads the
 * actual Merchant navigation — not a copy of it.
 */
let mockPathname = '/merchant-overview';
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
}));
jest.mock('@/components/auth/AuthContext', () => ({
  useAuthContext: () => ({ account: { id: 'a1', email: 'retailer@demo.thescratchx.com', firstName: 'Demo' }, logout: jest.fn() }),
}));
jest.mock('@/hooks/queries/useNotificationsQuery', () => ({ useNotificationsQuery: () => ({ data: { unread: 0 } }) }));
jest.mock('@/hooks/queries/usePlatformSettingsQuery', () => ({ usePlatformSettingsQuery: () => ({ data: {} }) }));
jest.mock('@/components/sidebar/PlanStatusCard', () => function PlanStatusCard() { return 'PLAN-STATUS-CARD'; });
jest.mock('@/components/policy/PlatformNoticeModal', () => function PlatformNoticeModal() { return null; });
// CSS modules: each class name renders as itself.
const mockCss = () => new Proxy({}, { get: (_target, key) => String(key) });
jest.mock('@/components/dashboards/DashboardLayout.module.css', () => mockCss());
jest.mock('@/components/demo/ExitDemoButton.module.css', () => mockCss());
jest.mock('@/app/demo/DemoLanding.module.css', () => mockCss());
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));

import mongoose from 'mongoose';

/** Loads modules fresh with DEMO_MODE on or off; React and the renderer come from the same load. */
function load(demo, paths) {
  const previous = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  const out = {};
  // The fresh load must use the test's (connected) mongoose, not a second unconnected copy.
  const connectedMongoose = require('mongoose');
  jest.doMock('mongoose', () => connectedMongoose);
  jest.isolateModules(() => {
    out.React = require('react');
    out.render = require('react-dom/server').renderToString;
    for (const [key, path] of Object.entries(paths)) out[key] = require(path);
  });
  if (previous === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = previous;
  return out;
}

const hrefs = (html) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

function renderMerchantLayout(demo) {
  const { React, render, layout } = load(demo, { layout: '@/components/dashboards/DashboardLayout' });
  return render(React.createElement(layout.default, { role: 'Merchant' }, 'PAGE'));
}

describe('Merchant panel', () => {
  it('is unchanged with the flag off: full sidebar, plan card, no banner', () => {
    const html = renderMerchantLayout(false);
    for (const href of ['/subscription', '/team', '/support', '/settings', '/studio', '/campaign', '/customers']) {
      expect(hrefs(html)).toContain(href);
    }
    expect(html).toContain('PLAN-STATUS-CARD');
    expect(html).not.toContain('Exit demo');
  });

  it('in the demo shows only demo pages, no plan card, and Exit demo in the header', () => {
    mockPathname = '/campaign'; // opens the Campaigns group, so its sub-items render too
    const html = renderMerchantLayout(true);
    mockPathname = '/merchant-overview';
    const links = hrefs(html);
    for (const href of ['/merchant-overview', '/campaign', '/lucky-draws', '/lucky-draws/redeem', '/customers',
      '/analytics', '/stores', '/notifications']) {
      expect(links).toContain(href);
    }
    for (const href of ['/subscription', '/team', '/support', '/settings', '/studio', '/studio/whatsapp-templates']) {
      expect(links).not.toContain(href);
    }
    const { isDemoPageAllowed } = require('@/lib/demoMode');
    // Every page link left in the panel opens in the demo (file paths are React's image preloads).
    for (const href of links.filter((h) => !/\.[a-z0-9]+$/i.test(h))) {
      expect([href, isDemoPageAllowed(href)]).toEqual([href, true]);
    }
    expect(html).not.toContain('PLAN-STATUS-CARD');
    // Exit demo sits in the header (next to notifications), not in a strip under it.
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(header).toContain('Exit demo');
    expect(html.match(/Exit demo/g)).toHaveLength(1);
    expect(html).not.toContain('resets every night');
  });
});

describe('/demo landing page', () => {
  it('does not exist with the flag off', async () => {
    const { page } = load(false, { page: '@/app/demo/page' });
    await expect(page.default({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });

  it('finds the newest live campaigns for the customer cards, and reads ?locked=1 and the access code', async () => {
    const { page } = load(true, { page: '@/app/demo/page' });
    const { DEMO_JOURNEY_CAMPAIGN_NAME } = require('@/lib/demoMode');
    const db = mongoose.connection.db;
    const DAY = 24 * 60 * 60 * 1000;
    const live = { status: 'active', startDate: new Date(Date.now() - DAY), endDate: new Date(Date.now() + DAY) };

    let element = await page.default({ searchParams: Promise.resolve({}) });
    expect(element.props).toMatchObject({ locked: false, needsAccessCode: false, instantWinCampaignId: null, luckyDrawCampaignId: null });

    const { insertedId: retailerId } = await db.collection('accounts').insertOne({ email: 'retailer@demo.thescratchx.com', role: 'Merchant', status: 'active' });
    const { insertedId: wholesalerId } = await db.collection('accounts').insertOne({ email: 'wholesaler@demo.thescratchx.com', role: 'Merchant', status: 'active' });
    const { insertedId: strangerId } = await db.collection('accounts').insertOne({ email: 'someone@else.in', role: 'Merchant', status: 'active' });
    // Instant Win: the newest live one of the two demo Merchants (not ended, not future, not someone else's).
    await db.collection('campaigns').insertOne({ merchantId: retailerId, campaignName: 'Older', ...live, createdAt: new Date(Date.now() - 2 * DAY) });
    const { insertedId: newestId } = await db.collection('campaigns').insertOne({ merchantId: retailerId, campaignName: 'Made in the demo', ...live, createdAt: new Date() });
    await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: 'Ended', ...live, status: 'ended', createdAt: new Date(Date.now() + 1000) });
    await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: 'Future', ...live, startDate: new Date(Date.now() + DAY), createdAt: new Date(Date.now() + 2000) });
    await db.collection('campaigns').insertOne({ merchantId: strangerId, campaignName: 'Not demo', ...live, createdAt: new Date(Date.now() + 3000) });
    // Lucky Draw: the newest open one.
    await db.collection('luckydrawcampaigns').insertOne({ merchantId: retailerId, ...live, status: 'draft', createdAt: new Date(Date.now() + 1000) });
    const { insertedId: drawId } = await db.collection('luckydrawcampaigns').insertOne({ merchantId: retailerId, ...live, createdAt: new Date() });

    process.env.DEMO_ACCESS_CODE = 'letmein';
    try {
      element = await page.default({ searchParams: Promise.resolve({ locked: '1' }) });
    } finally {
      delete process.env.DEMO_ACCESS_CODE;
    }
    expect(element.props).toMatchObject({
      locked: true, needsAccessCode: true, instantWinCampaignId: String(newestId), luckyDrawCampaignId: String(drawId),
    });

    // The full sample data's Customer journey campaign wins when it is live.
    const { insertedId: journeyId } = await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: DEMO_JOURNEY_CAMPAIGN_NAME, ...live, createdAt: new Date(Date.now() - 5 * DAY) });
    element = await page.default({ searchParams: Promise.resolve({}) });
    expect(element.props.instantWinCampaignId).toBe(String(journeyId));
  });

  it('shows the six demo cards from the design, the locked message and the access-code field', () => {
    const { React, render, landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    const Landing = landing.default;

    const plain = render(React.createElement(Landing, { locked: false, needsAccessCode: false, instantWinCampaignId: 'c1', luckyDrawCampaignId: 'd1' }));
    expect(plain).toContain('Explore ScratchX');
    for (const [title, subtitle] of [['Retailer', 'Business Panel'], ['Wholesaler', 'Business Panel'], ['Instant Win', 'Campaign Demo'],
      ['Lucky Draw', 'Campaign Demo'], ['Instant Win (Cust.)', 'Customer Demo'], ['Lucky Draw (Cust.)', 'Customer Demo']]) {
      expect(plain).toContain(`>${title}</span>`);
      expect(plain).toContain(subtitle);
    }
    expect(plain.match(/<img src="\/demo\/[a-z-]+\.webp"/g)).toHaveLength(6);
    expect(plain).toContain('© Copyright 2026 | Powered by Desartist');
    expect(plain).not.toContain("isn&#x27;t part of the demo");
    expect(plain).not.toContain('Demo access code');

    const locked = render(React.createElement(Landing, { locked: true, needsAccessCode: true, instantWinCampaignId: null, luckyDrawCampaignId: null }));
    expect(locked).toContain('That section isn&#x27;t part of the demo');
    expect(locked).toContain('Demo access code');
  });

  it('the illustrations exist', () => {
    const fs = require('fs');
    const { landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    for (const card of landing.DEMO_CARDS) expect(fs.existsSync(`public${card.image}`)).toBe(true);
  });

  it('every demo starts on a page the demo allows, as a known persona', () => {
    const { landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    const { isDemoPageAllowed, DEMO_PERSONAS, DEMO_MERCHANT_PAGES, matchesPrefix } = require('@/lib/demoMode');
    for (const card of landing.DEMO_CARDS.filter((c) => c.kind === 'business')) {
      expect(isDemoPageAllowed(card.target)).toBe(true);
      expect(DEMO_MERCHANT_PAGES.some((p) => matchesPrefix(card.target, p))).toBe(true);
      expect(DEMO_PERSONAS).toHaveProperty(card.persona);
    }
  });

  it('customer cards open public pages the demo allows; their "create one" pages are allowed too', () => {
    const { landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    const { isDemoPageAllowed } = require('@/lib/demoMode');
    const customer = landing.DEMO_CARDS.filter((c) => c.kind === 'customer');
    expect(customer.map((c) => c.campaign)).toEqual(['instantWin', 'luckyDraw']);
    for (const path of ['/scan/abc', '/lucky-draw/abc', '/demo/lucky-draw/abc', '/campaign/new', '/lucky-draws/new']) expect([path, isDemoPageAllowed(path)]).toEqual([path, true]);
    for (const card of customer) expect(landing.DEMO_CARDS.map((c) => c.key)).toContain(card.createCard);
  });
});
