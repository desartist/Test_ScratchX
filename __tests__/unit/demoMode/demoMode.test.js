/** lib/demoMode.js — which pages and APIs exist in the demo. */
import {
  IS_DEMO, matchesPrefix, isDemoPageAllowed, isDemoApiAllowed, DEMO_PERSONAS,
} from '@/lib/demoMode';

it('is off unless NEXT_PUBLIC_DEMO_MODE is exactly "true"', () => {
  expect(IS_DEMO).toBe(false);
  expect(DEMO_PERSONAS.retailer.email).toBe('retailer@demo.thescratchx.com');
  expect(DEMO_PERSONAS.wholesaler.email).toBe('wholesaler@demo.thescratchx.com');
});

it('matches whole path segments only', () => {
  expect(matchesPrefix('/demo', '/demo')).toBe(true);
  expect(matchesPrefix('/demo/x', '/demo')).toBe(true);
  expect(matchesPrefix('/demo-follow-ups', '/demo')).toBe(false);
  expect(matchesPrefix('/lucky-draws', '/lucky-draw')).toBe(false);
  expect(matchesPrefix('/campaign-intelligence', '/campaign')).toBe(false);
  expect(matchesPrefix('/anything', '/')).toBe(false); // '/' means the home page only
  expect(matchesPrefix('/', '/')).toBe(true);
});

it.each([
  ['/', true], ['/demo', true], ['/dashboard', true], ['/merchant-overview', true],
  ['/campaign', true], ['/campaign/new', true], ['/campaign/abc123/edit', true],
  ['/lucky-draws', true], ['/lucky-draws/redeem', true], ['/stores', true], ['/stores/abc', true],
  ['/customers', true], ['/analytics', true], ['/notifications', true], ['/privacy-policy', true],
  ['/scan/abc', true], ['/coupon/abc', true], ['/lucky-draw/abc', true], ['/lucky-draw/abc/terms', true],
  ['/scratch-card/abc', true], ['/customer/campaign/abc/scratch', true],
  // not part of the demo
  ['/stores/create', false], ['/billing', false], ['/billing/checkout', false], ['/subscription', false],
  ['/subscription-required', false], ['/subscriptions', false], ['/team', false], ['/settings', false],
  ['/store-settings', false], ['/studio/whatsapp-templates', false], ['/support', false],
  ['/admin-overview', false], ['/sd-network', false], ['/distributor-overview', false], ['/leads', false],
  ['/demo-follow-ups', false], ['/campaign-intelligence', false], ['/store-campaigns', false],
  ['/onboarding', false], ['/auth/login', false],
])('page %s allowed: %s', (path, allowed) => {
  expect(isDemoPageAllowed(path)).toBe(allowed);
});

it.each([
  ['/api/auth/me', 'GET', true], ['/api/auth/me', 'POST', false],
  ['/api/auth/logout', 'POST', true], ['/api/auth/refresh', 'POST', true],
  ['/api/demo/login', 'POST', true],
  ['/api/campaigns', 'POST', true], ['/api/campaigns/abc', 'PATCH', true], ['/api/campaign/create', 'POST', true],
  ['/api/campaign_range', 'POST', true], ['/api/ranges/x', 'DELETE', true],
  ['/api/lucky-draws/campaigns', 'POST', true], ['/api/customer/participate', 'POST', true],
  ['/api/scan', 'POST', true], ['/api/analytics/kpi-summary', 'GET', true],
  ['/api/dashboard/retailer', 'GET', true], ['/api/dashboard', 'POST', false],
  ['/api/stores', 'GET', true], ['/api/stores', 'HEAD', true], ['/api/stores', 'POST', false], ['/api/stores/delete', 'DELETE', false],
  ['/api/customers', 'GET', true], ['/api/notifications', 'GET', true], ['/api/notifications/x/read', 'PATCH', true],
  ['/api/scratches/status', 'GET', true], ['/api/scratches/purchase-pack', 'POST', false],
  ['/api/merchant/scratch-requests', 'GET', true], ['/api/merchant/scratch-requests/x/approve', 'POST', false],
  ['/api/merchants/scratch-info', 'GET', true], ['/api/settings/public', 'GET', true],
  // refused outright
  ['/api/payment/create-order', 'POST', false], ['/api/billing/invoices', 'GET', false],
  ['/api/subscription/current', 'GET', true], ['/api/subscription/status', 'GET', true],
  ['/api/subscription/purchase', 'POST', false], ['/api/subscription/cancel', 'POST', false],
  ['/api/subscription/reload', 'POST', false], ['/api/admin/accounts', 'GET', false],
  ['/api/distributor/leads', 'GET', false], ['/api/team/members', 'GET', true], ['/api/team/members', 'POST', false],
  ['/api/team/seats/request', 'POST', false], ['/api/whatsapp/templates', 'GET', true], ['/api/whatsapp/templates/x', 'DELETE', false],
  ['/api/settings/profile', 'GET', false], ['/api/upload/profile-image', 'POST', false],
  ['/api/debug/cookies', 'GET', false], ['/api/setup/reset-merchant-scratch-cards', 'POST', false],
  ['/api/cron/expiry', 'GET', false], ['/api/auth/password-login', 'POST', false],
  ['/api/auth/otp-send', 'POST', false], ['/api/whatsapp/share', 'POST', false], ['/api/whatsapp/upload-image', 'POST', false],
  ['/api/customers-export', 'GET', false], ['/api/settings/public-x', 'GET', false],
])('API %s %s allowed: %s', (path, method, allowed) => {
  expect(isDemoApiAllowed(path, method)).toBe(allowed);
});
