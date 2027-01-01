/**
 * Demo Mode — the switch and the rules for demo.thescratchx.com.
 *
 * The demo is the same codebase deployed separately (branch `demo`, database `scratchx_demo`)
 * with DEMO_MODE=true. Everywhere else the flag is unset and every piece of demo code must do
 * nothing, so this file is safe to merge into beta_app and main.
 *
 * Like lib/featureFlags.js this file has NO imports, so it is safe in the middleware, in server
 * routes and in client components alike. DEMO_MODE is a plain (server-side) variable — no
 * NEXT_PUBLIC_ prefix, so Vercel can keep it as a Secret. The server reads it from the
 * environment; the browser can't see server variables, so app/layout.js writes the flag into the
 * page (DEMO_FLAG_GLOBAL) before any app code runs, and browser code reads it from there. Both
 * sides therefore agree, including during hydration.
 *
 * Only the Merchant panel is demoed (Retailer and Wholesaler), plus the public customer journey
 * (QR → scan → scratch card / lucky draw entry). The lists below are the whole demo surface:
 * anything not listed is refused by middleware.js — hidden UI is not security.
 */

/** The global app/layout.js sets in the browser when the demo is on. */
export const DEMO_FLAG_GLOBAL = '__SX_DEMO_MODE__';

export const IS_DEMO =
  typeof window === 'undefined'
    ? process.env.DEMO_MODE === 'true'
    : window[DEMO_FLAG_GLOBAL] === true;

/**
 * Demo-only copies of shared variables. The demo usually lives in the same Vercel project as the
 * main app, whose Preview environment already has MONGODB_URI, JWT_SECRET… — so the demo's values
 * are stored as DEMO_MONGODB_URI, DEMO_JWT_SECRET… and, only when DEMO_MODE=true, copied over the
 * plain names once at server start (instrumentation.js → applyDemoEnv). Without DEMO_MODE nothing
 * changes. An explicit list: other DEMO_* variables (DEMO_ACCESS_CODE…) are not touched.
 */
export const DEMO_ENV_KEYS = [
  'MONGODB_URI', 'MONGOOSE_AUTO_INDEX',
  'COOKIE_SECRET', 'JWT_SECRET', 'JWT_REFRESH_SECRET', 'JWT_RESET_SECRET',
  'LUCKY_DRAW_TOKEN_SECRET', 'CRON_SECRET',
  'APP_URL', 'API_URL', 'CLIENT_URL',
  'PAYMENT_TEST_MODE', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET',
  'OTP_PROVIDER',
];

/** Copies each set DEMO_<NAME> onto <NAME> when DEMO_MODE=true. Returns the names it replaced. */
//
// Called at server start (instrumentation.js) AND on every connectDB(): the Next.js dev server can
// reset process.env while it runs (e.g. when it reloads its env settings), which silently undid the
// start-up copy — demo logins were then signed with the plain COOKIE_SECRET and the middleware
// (which checks DEMO_COOKIE_SECRET) threw every session out. Re-applying is cheap and idempotent.
export function applyDemoEnv(env = process.env) {
  if (env.DEMO_MODE !== 'true') return [];
  const applied = [];
  for (const name of DEMO_ENV_KEYS) {
    const value = env[`DEMO_${name}`];
    if (value === undefined || value === '') continue;
    env[name] = value;
    applied.push(name);
  }
  return applied;
}

/**
 * The secret that signs the authToken cookie — the same rule as isValidAuthToken in middleware.js:
 * the demo's own DEMO_COOKIE_SECRET when DEMO_MODE=true, else COOKIE_SECRET. Read at call time,
 * so login and the middleware always agree even if process.env was reset (see applyDemoEnv).
 */
export function getCookieSecret(env = process.env) {
  return (env.DEMO_MODE === 'true' && env.DEMO_COOKIE_SECRET) || env.COOKIE_SECRET;
}

/** The seeded Merchant accounts the demo landing page signs in as. */
export const DEMO_PERSONAS = {
  retailer: { email: 'retailer@demo.thescratchx.com' },
  wholesaler: { email: 'wholesaler@demo.thescratchx.com' },
};

/**
 * The seeded public campaign the landing page shows as a QR code ("Customer journey" demo).
 * It belongs to the Wholesaler persona — wholesale campaigns skip the 250 m store geofence, so a
 * prospect can play it from anywhere. lib/demo/seedDemo.js creates it under exactly this name.
 */
export const DEMO_JOURNEY_CAMPAIGN_NAME = 'ScratchX Demo — Customer journey';

/** Where a refused page is sent, and the landing page itself. */
export const DEMO_HOME = '/demo';
export const DEMO_LOCKED_PATH = '/demo?locked=1';

/** Merchant panel pages in the demo — they need a demo session (each covers its sub-paths). */
export const DEMO_MERCHANT_PAGES = [
  '/dashboard', // only a router: middleware sends a Merchant on to /merchant-overview
  '/merchant-overview',
  '/campaign',
  '/lucky-draws',
  '/stores',
  '/customers',
  '/analytics',
  '/notifications',
  '/privacy-policy', // linked from the sidebar footer
];

/** The public customer journey — no login. */
export const DEMO_PUBLIC_PAGES = ['/scan', '/coupon', '/lucky-draw', '/scratch-card', '/customer'];

/** Pages a visitor may open in the demo (each also covers its sub-paths). */
export const DEMO_ALLOWED_PAGES = ['/', DEMO_HOME, ...DEMO_MERCHANT_PAGES, ...DEMO_PUBLIC_PAGES];

/**
 * Pages refused even though they sit under an allowed prefix. Everything not in
 * DEMO_ALLOWED_PAGES is refused anyway; the rest of this list documents the Merchant sidebar
 * items that are deliberately not part of the demo.
 */
export const DEMO_BLOCKED_PAGES = [
  '/stores/create',
  '/billing',
  '/subscription',
  '/subscriptions',
  '/subscription-required',
  '/onboarding',
  '/team',
  '/settings',
  '/store-settings',
  '/studio',
  '/support',
];

/** APIs open to every method in the demo (they only touch the demo database). */
export const DEMO_ALLOWED_APIS = [
  '/api/demo',
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/campaigns',
  '/api/campaign',
  '/api/campaign_range',
  '/api/ranges',
  '/api/lucky-draws',
  '/api/customer', // public customer journey
  '/api/scan',
  '/api/analytics',
  '/api/notifications', // marking a notification read only touches the demo database
];

/** APIs the demo may only read (GET / HEAD). */
export const DEMO_READ_ONLY_APIS = [
  '/api/auth/me',
  '/api/dashboard',
  '/api/stores',
  '/api/customers',
  '/api/scratches', // GET only: POST /api/scratches/purchase-pack is a payment
  '/api/merchant',
  '/api/merchants/scratch-info',
  '/api/settings/public',
  '/api/subscription', // the plan status the campaign pages check; buying, upgrading and cancelling are POSTs
  '/api/team', // store team list on the campaign page
  '/api/whatsapp/templates', // listed in the share dialog; sharing itself stays off
];

const READ_METHODS = ['GET', 'HEAD'];

/** True when `pathname` is `prefix` or lies under it — whole path segments only. */
export function matchesPrefix(pathname, prefix) {
  if (prefix === '/') return pathname === '/';
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

const matchesAny = (pathname, list) => list.some((prefix) => matchesPrefix(pathname, prefix));

/** May this page be opened in the demo? */
export function isDemoPageAllowed(pathname) {
  if (matchesAny(pathname, DEMO_BLOCKED_PAGES)) return false;
  return matchesAny(pathname, DEMO_ALLOWED_PAGES);
}

/** May this API be called with this method in the demo? */
export function isDemoApiAllowed(pathname, method = 'GET') {
  if (matchesAny(pathname, DEMO_ALLOWED_APIS)) return true;
  if (matchesAny(pathname, DEMO_READ_ONLY_APIS)) return READ_METHODS.includes(String(method).toUpperCase());
  return false;
}

/**
 * The sidebar for the demo: only items (and sub-items) the demo can open. An item whose own
 * page is refused is dropped with its sub-items.
 */
export function demoNavItems(nav) {
  const keep = (items = []) =>
    items
      .filter((item) => isDemoPageAllowed(item.href))
      .map((item) => (item.children ? { ...item, children: item.children.filter((c) => isDemoPageAllowed(c.href)) } : item));
  return { ...nav, primary: keep(nav.primary), secondary: keep(nav.secondary) };
}

// ── Real-world side effects ──────────────────────────────────────────────────────────────────
// Nothing leaves the demo: no email, SMS or WhatsApp is ever sent, and every one-time code is
// this fixed value (shown as a hint on the customer's code screen).

export const DEMO_OTP_CODE = '123456';

/** "priya@example.com" -> "p***@example.com", "+919876543210" -> "+91******3210": logs never hold full contacts. */
export function maskContact(value) {
  const text = String(value ?? '');
  const at = text.indexOf('@');
  if (at > 0) return `${text[0]}***${text.slice(at)}`;
  if (text.length > 7) return `${text.slice(0, 3)}${'*'.repeat(text.length - 7)}${text.slice(-4)}`;
  return '***';
}

/**
 * Stands in for a real send in the demo: logs what would have gone out (masked) and reports
 * success, so demo flows carry on exactly as if the message was delivered.
 */
export function demoSkippedSend(channel, to, what = '') {
  console.log(`[demo] ${channel} not sent (demo mode) to ${maskContact(to)}${what ? `: ${what}` : ''}`);
  return { success: true, messageId: `demo-${Date.now()}`, demo: true };
}
