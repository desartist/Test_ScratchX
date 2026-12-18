/**
 * Demo Mode UI (phase 2): the Merchant sidebar, the demo banner and the /demo landing page.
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
jest.mock('@/components/demo/DemoBanner.module.css', () => mockCss());
jest.mock('@/app/demo/DemoLanding.module.css', () => mockCss());
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));

import mongoose from 'mongoose';

/** Loads modules fresh with NEXT_PUBLIC_DEMO_MODE on or off; React and the renderer come from the same load. */
function load(demo, paths) {
  const previous = process.env.NEXT_PUBLIC_DEMO_MODE;
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = 'true';
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  const out = {};
  // The fresh load must use the test's (connected) mongoose, not a second unconnected copy.
  const connectedMongoose = require('mongoose');
  jest.doMock('mongoose', () => connectedMongoose);
  jest.isolateModules(() => {
    out.React = require('react');
    out.render = require('react-dom/server').renderToString;
    for (const [key, path] of Object.entries(paths)) out[key] = require(path);
  });
  if (previous === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
  else process.env.NEXT_PUBLIC_DEMO_MODE = previous;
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

  it('in the demo shows only demo pages, no plan card, and the demo banner', () => {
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
    expect(html).toContain('Demo environment · sample data · resets every night');
    expect(html).toContain('Exit demo');
  });
});

describe('/demo landing page', () => {
  it('does not exist with the flag off', async () => {
    const { page } = load(false, { page: '@/app/demo/page' });
    await expect(page.default({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });

  it('finds the seeded customer-journey campaign, and reads ?locked=1 and the access-code setting', async () => {
    const { page } = load(true, { page: '@/app/demo/page' });
    const { DEMO_JOURNEY_CAMPAIGN_NAME } = require('@/lib/demoMode');
    const db = mongoose.connection.db;

    let element = await page.default({ searchParams: Promise.resolve({}) });
    expect(element.props).toMatchObject({ locked: false, needsAccessCode: false, journeyCampaignId: null });

    // The journey campaign belongs to the Wholesaler (no geofence); the Retailer's same-named campaign must not be picked.
    const { insertedId: retailerId } = await db.collection('accounts').insertOne({ email: 'retailer@demo.thescratchx.com', role: 'Merchant', status: 'active' });
    await db.collection('campaigns').insertOne({ merchantId: retailerId, campaignName: DEMO_JOURNEY_CAMPAIGN_NAME, status: 'active' });
    const { insertedId: wholesalerId } = await db.collection('accounts').insertOne({ email: 'wholesaler@demo.thescratchx.com', role: 'Merchant', status: 'active' });
    await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: 'Another campaign', status: 'active' });
    await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: DEMO_JOURNEY_CAMPAIGN_NAME, status: 'ended' });
    const { insertedId: journeyId } = await db.collection('campaigns').insertOne({ merchantId: wholesalerId, campaignName: DEMO_JOURNEY_CAMPAIGN_NAME, status: 'active' });

    process.env.DEMO_ACCESS_CODE = 'letmein';
    try {
      element = await page.default({ searchParams: Promise.resolve({ locked: '1' }) });
    } finally {
      delete process.env.DEMO_ACCESS_CODE;
    }
    expect(element.props).toMatchObject({ locked: true, needsAccessCode: true, journeyCampaignId: String(journeyId) });
  });

  it('shows the five demos, the locked message and the access-code field', () => {
    const { React, render, landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    const Landing = landing.default;

    const plain = render(React.createElement(Landing, { locked: false, needsAccessCode: false, journeyCampaignId: 'c123' }));
    for (const title of ['Retailer demo', 'Wholesaler demo', 'Campaign demo', 'Lucky Draw demo', 'Customer journey']) {
      expect(plain).toContain(title);
    }
    expect(plain.match(/Start demo/g)).toHaveLength(4);
    expect(hrefs(plain)).toContain('/scan/c123');
    expect(plain).not.toContain("isn&#x27;t part of the demo");
    expect(plain).not.toContain('Demo access code');

    const locked = render(React.createElement(Landing, { locked: true, needsAccessCode: true, journeyCampaignId: null }));
    expect(locked).toContain('That section isn&#x27;t part of the demo');
    expect(locked).toContain('Demo access code');
    expect(locked).toContain('The customer journey isn&#x27;t set up yet');
    expect(hrefs(locked).some((h) => h.startsWith('/scan/'))).toBe(false);
  });

  it('every demo starts on a page the demo allows, as a known persona', () => {
    const { landing } = load(true, { landing: '@/app/demo/DemoLanding' });
    const { isDemoPageAllowed, DEMO_PERSONAS, DEMO_MERCHANT_PAGES, matchesPrefix } = require('@/lib/demoMode');
    for (const card of landing.DEMO_CARDS) {
      expect(isDemoPageAllowed(card.target)).toBe(true);
      expect(DEMO_MERCHANT_PAGES.some((p) => matchesPrefix(card.target, p))).toBe(true);
      expect(DEMO_PERSONAS).toHaveProperty(card.persona);
    }
  });
});
