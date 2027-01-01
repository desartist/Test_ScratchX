/**
 * With the demo flag OFF (production, beta_app), the new middleware must behave exactly like the
 * one before Demo Mode (frozen in __tests__/fixtures/middleware.legacy.js): for every path and
 * every kind of cookie, the same pass-through / redirect / 401, the same cookies set or cleared,
 * the same headers forwarded. The matcher is wider now, so paths the old matcher never saw must
 * pass straight through.
 */
import { COOKIE_SECRET, COOKIE_CASES, loadMiddleware, outcome, matches } from './helpers';
import * as legacy from '../../fixtures/middleware.legacy';

const PATHS = [
  // old matcher paths (and their edges)
  '/auth/login', '/auth/login/x', '/auth/register', '/auth/signup', '/auth/forgot-password', '/auth',
  '/dashboard', '/dashboard/x', '/merchant-overview', '/merchant-overview/x',
  '/subscription-required', '/subscription-required/x', '/onboarding', '/onboarding/step-2',
  '/stores', '/stores/create', '/stores/abc', '/campaign', '/campaign/new', '/campaign/abc/edit',
  '/campaigns', '/campaigns/x', '/campaign-intelligence', '/lucky-draws', '/lucky-draws/redeem',
  '/analytics', '/customers', '/team', '/subscription', '/subscription/x', '/subscriptions',
  '/settings', '/billing', '/billing/checkout', '/studio', '/studio/whatsapp-templates',
  '/privacy-policy', '/api/dashboard', '/api/dashboard/retailer', '/api/campaigns', '/api/campaigns/x/status',
  '/api/lucky-draws/campaigns', '/api/ranges', '/api/stores', '/api/stores/delete', '/api/inventory',
  '/api/redemptions', '/api/subscription/current', '/api/subscription-x',
  // paths the old matcher never saw
  '/', '/demo', '/demo-follow-ups', '/admin-overview', '/sd-network', '/distributor-overview', '/leads',
  '/notifications', '/support', '/scan/abc', '/lucky-draw/abc', '/customer/campaign/abc/scratch',
  '/scratch-card/abc', '/coupon/abc', '/store-campaigns', '/stores-x',
  '/api/auth/me', '/api/auth/logout', '/api/admin/accounts', '/api/payment/create-order',
  '/api/customer/participate', '/api/notifications', '/api/demo/login', '/api/setup/reset-merchant-scratch-cards',
  '/api/admin/x.png', '/lucky-draw/banner.png', '/Logo.webp', '/favicon.ico', '/icons/x.png',
  '/manifest.webmanifest', '/robots.txt',
];

beforeAll(() => { process.env.COOKIE_SECRET = COOKIE_SECRET; });

const current = loadMiddleware(false);

it('the old matcher list is exactly isLegacyPath()', () => {
  for (const path of PATHS) {
    expect([path, current.isLegacyPath(path)]).toEqual([path, matches(legacy.config, path)]);
  }
});

it('the new matcher still reaches every path the old one did', () => {
  for (const path of PATHS) {
    if (matches(legacy.config, path)) expect([path, matches(current.config, path)]).toEqual([path, true]);
  }
});

describe.each(Object.keys(COOKIE_CASES))('cookies: %s', (cookieCase) => {
  it.each(PATHS)('%s behaves exactly as before', async (path) => {
    for (const method of path.startsWith('/api') ? ['GET', 'POST'] : ['GET']) {
      const opts = { method, cookies: COOKIE_CASES[cookieCase] };
      expect(await outcome(current, path, opts)).toEqual(await outcome(legacy, path, opts));
    }
  });
});
