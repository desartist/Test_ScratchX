/**
 * With the demo flag ON (demo.thescratchx.com): only the Merchant panel and the public customer
 * journey exist. Every block is enforced here, whatever the UI shows and whatever the cookies say.
 */
import { COOKIE_SECRET, COOKIE_CASES, loadMiddleware, makeRequest, matches } from './helpers';

beforeAll(() => { process.env.COOKIE_SECRET = COOKIE_SECRET; });

const demo = loadMiddleware(true);
const run = (path, { method = 'GET', cookies = COOKIE_CASES.none } = {}) => demo.middleware(makeRequest(path, { method, cookies }));
const location = (res) => {
  const value = res.headers.get('location');
  if (!value) return null;
  const url = new URL(value);
  return url.pathname + url.search;
};
const cleared = (res) => (res.headers.get('set-cookie') || '').includes('authToken=;');
const isPass = (res) => res.status === 200 && res.headers.get('x-middleware-next') === '1';

it('the matcher sees every page and API, but not build or top-level static files', () => {
  for (const path of ['/', '/demo', '/billing', '/admin-overview', '/api/admin/accounts', '/api/admin/x.png',
    '/lucky-draw/banner.png', '/stores/x.json', '/api/payment/create-order']) {
    expect([path, matches(demo.config, path)]).toEqual([path, true]);
  }
  for (const path of ['/_next/static/chunks/a.js', '/_next/image', '/favicon.ico', '/Logo.webp',
    '/manifest.webmanifest', '/robots.txt', '/icons/icon-192.png', '/__nextjs_original-stack-frame']) {
    expect([path, matches(demo.config, path)]).toEqual([path, false]);
  }
});

it('the home page, login and sign-up lead to the demo landing page', async () => {
  for (const path of ['/', '/auth/login', '/auth/signup', '/auth/register', '/auth/forgot-password']) {
    const res = await run(path);
    expect([path, location(res)]).toEqual([path, '/demo']);
  }
  expect(isPass(await run('/demo'))).toBe(true);
});

it('pages outside the demo go to /demo?locked=1, even for a signed-in Merchant', async () => {
  for (const path of ['/billing', '/team', '/admin-overview', '/sd-network', '/settings', '/subscription',
    '/stores/create', '/studio/whatsapp-templates', '/support', '/demo-follow-ups', '/leads', '/stores/x.json/../create']) {
    const res = await run(path, { cookies: COOKIE_CASES.merchant });
    expect([path, location(res)]).toEqual([path, '/demo?locked=1']);
  }
});

it('APIs outside the demo answer 403, for any method', async () => {
  for (const [path, method] of [['/api/payment/create-order', 'POST'], ['/api/admin/accounts', 'GET'],
    ['/api/admin/x.png', 'GET'], ['/api/subscription/purchase', 'POST'], ['/api/scratches/purchase-pack', 'POST'],
    ['/api/stores', 'POST'], ['/api/team/members', 'POST'], ['/api/setup/reset-merchant-scratch-cards', 'POST'],
    ['/api/auth/password-login', 'POST'], ['/api/billing/invoices', 'GET']]) {
    const res = await run(path, { method, cookies: COOKIE_CASES.merchant });
    expect([path, method, res.status]).toEqual([path, method, 403]);
    expect(await res.json()).toEqual({ success: false, error: 'Not available in demo', data: null });
  }
});

it('a signed-in Merchant uses the demo pages and APIs normally', async () => {
  for (const path of ['/merchant-overview', '/campaign', '/campaign/new', '/lucky-draws', '/lucky-draws/redeem',
    '/stores', '/customers', '/analytics', '/notifications']) {
    const res = await run(path, { cookies: COOKIE_CASES.merchant });
    expect([path, res.status, res.headers.get('x-middleware-next')]).toEqual([path, 200, '1']);
  }
  expect(location(await run('/dashboard', { cookies: COOKIE_CASES.merchant }))).toBe('/merchant-overview');
  for (const [path, method] of [['/api/campaigns', 'POST'], ['/api/stores', 'GET'], ['/api/dashboard/retailer', 'GET'],
    ['/api/lucky-draws/campaigns', 'POST'], ['/api/auth/me', 'GET'], ['/api/scratches/status', 'GET']]) {
    const res = await run(path, { method, cookies: COOKIE_CASES.merchant });
    expect([path, res.status]).toEqual([path, 200]);
  }
});

it('the customer journey needs no login', async () => {
  for (const path of ['/scan/abc', '/coupon/abc', '/lucky-draw/abc', '/lucky-draw/abc/terms', '/scratch-card/abc',
    '/customer/campaign/abc/scratch']) {
    expect([path, isPass(await run(path))]).toEqual([path, true]);
  }
  expect(isPass(await run('/api/customer/participate', { method: 'POST' }))).toBe(true);
  expect(isPass(await run('/api/scan', { method: 'POST' }))).toBe(true);
});

it('Merchant pages without a session go to the landing page (there is no login page)', async () => {
  for (const path of ['/merchant-overview', '/campaign', '/stores', '/notifications', '/dashboard']) {
    expect([path, location(await run(path))]).toEqual([path, '/demo']);
  }
  // APIs without a session are left to the normal 401 checks.
  expect((await run('/api/stores')).status).toBe(401);
});

it('any role but Merchant is signed out — including a forged accountRole cookie', async () => {
  for (const cookies of [COOKIE_CASES.superAdmin, COOKIE_CASES.distributor,
    { ...COOKIE_CASES.merchant, accountRole: 'Super_Admin' }]) {
    const page = await run('/admin-overview', { cookies });
    expect(location(page)).toBe('/demo');
    expect(cleared(page)).toBe(true);
    const own = await run('/merchant-overview', { cookies });
    expect(location(own)).toBe('/demo');
    const api = await run('/api/admin/accounts', { cookies });
    expect(api.status).toBe(401);
    expect(cleared(api)).toBe(true);
    const home = await run('/demo', { cookies });
    expect(isPass(home) || home.status === 200).toBe(true);
    expect(cleared(home)).toBe(true);
  }
});

it('a session from app.thescratchx.com (other COOKIE_SECRET) or a forged token is not a session', async () => {
  for (const cookies of [COOKIE_CASES.otherSecret, COOKIE_CASES.forgedToken]) {
    const res = await run('/merchant-overview', { cookies });
    expect(location(res)).toBe('/demo');
    expect(cleared(res)).toBe(true);
    expect((await run('/api/stores', { cookies })).status).toBe(401);
  }
});
