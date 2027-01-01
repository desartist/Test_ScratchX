import { NextResponse } from "next/server";
import { dashboardForRole } from "@/lib/permissions";
import {
  IS_DEMO,
  DEMO_HOME,
  DEMO_LOCKED_PATH,
  DEMO_MERCHANT_PAGES,
  matchesPrefix,
  isDemoPageAllowed,
  isDemoApiAllowed,
} from "@/lib/demoMode";

const LOGIN_PATH = "/auth/login";

// Cookies cleared when a session is rejected, so a stale or forged token
// doesn't keep getting resent on every subsequent request.
const AUTH_COOKIES = [
  'authToken',
  'refreshToken',
  'sessionId',
  'accountId',
  'accountRole',
  'userEmail',
  'merchantHasStore',
  'merchantHasSub',
];

/**
 * The authToken cookie is HMAC-SHA256(COOKIE_SECRET, sessionId), minted at
 * login (lib/setAuthSession.js). Middleware runs on the Edge runtime, so this
 * uses Web Crypto rather than node:crypto — but it must produce the exact same
 * hex digest that lib/auth.js verifies server-side.
 *
 * This is a signature check only. Middleware cannot reach the database, so it
 * cannot know whether the session is still active or the account still exists;
 * that remains the job of requireAuth()/getLoginToken() in the API routes and
 * the dashboard layout. The point here is that a fabricated cookie no longer
 * buys an attacker a rendered dashboard shell.
 */
async function isValidAuthToken(token, sessionId) {
  // Same secret the server uses: the demo's DEMO_COOKIE_SECRET when DEMO_MODE=true (see
  // applyDemoEnv in lib/demoMode.js). Named literally — the Edge runtime only receives variables
  // the code spells out.
  const secret =
    (process.env.DEMO_MODE === 'true' && process.env.DEMO_COOKIE_SECRET) || process.env.COOKIE_SECRET;
  if (!secret || !token || !sessionId) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(sessionId));
  const expected = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  // Constant-time comparison.
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) {
    diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function clearAuthCookies(response) {
  for (const name of AUTH_COOKIES) {
    response.cookies.set(name, '', { maxAge: 0, path: '/' });
  }
  return response;
}

/**
 * The ScratchX product rules — exactly as they were before Demo Mode. In production
 * (demo flag off) this runs only for the paths the old matcher listed (isLegacyPath).
 */
async function legacyMiddleware(request) {
  const pathname = request.nextUrl.pathname;

  // Build request headers once — always include x-pathname so server
  // components (layouts) can read the current path without JS.
  //
  // Deliberately does NOT forward x-user-id / x-user-role / x-user-email.
  // Those were derived from the accountRole/accountId cookies, which are not
  // httpOnly and so are attacker-controlled; forwarding them as if they were
  // authoritative is what let a forged header act as another account. Every
  // route now derives identity from requireAuth() instead.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', pathname);

  const authTokenCookie  = request.cookies.get('authToken')?.value;
  const sessionId        = request.cookies.get('sessionId')?.value;
  const role             = request.cookies.get('accountRole')?.value;
  const merchantHasStore = request.cookies.get('merchantHasStore')?.value;
  const merchantHasSub   = request.cookies.get('merchantHasSub')?.value;

  const withHeaders = { request: { headers: requestHeaders } };

  // A session counts as present only if the cookie's signature checks out.
  const hasSession = await isValidAuthToken(authTokenCookie, sessionId);

  // A token that was supplied but failed verification is stale or forged —
  // strip the cookies so the browser stops resending it.
  const hasRejectedToken = Boolean(authTokenCookie) && !hasSession;

  // ── Redirect already-authenticated users away from auth pages ─────────
  if (
    pathname.startsWith('/auth/login') ||
    pathname.startsWith('/auth/register') ||
    pathname.startsWith('/auth/signup')
  ) {
    if (hasSession) {
      // Send them to their own dashboard, not always the merchant one — a
      // signed-in Distributor or Super_Admin hitting /auth/login was being
      // bounced into /merchant-overview regardless of role.
      const target = dashboardForRole(role) || '/dashboard';
      return NextResponse.redirect(new URL(target, request.url));
    }
    // Let them reach the login page, but drop the bad cookies on the way in —
    // otherwise the branch above would bounce them straight back out.
    return hasRejectedToken
      ? clearAuthCookies(NextResponse.next(withHeaders))
      : NextResponse.next(withHeaders);
  }

  // ── /dashboard is just a router: send each role to its real dashboard ──
  // This used to be done by the page itself, which rendered a full-screen
  // spinner, fetched /api/auth/me to learn the role, then client-side pushed —
  // an extra round trip and a blank screen on every single login. The role is
  // already in a cookie, so resolve it here and the browser never loads that
  // page at all. If the cookie is missing or unrecognised we fall through and
  // let the page do its /api/auth/me lookup as before.
  if (pathname === '/dashboard' && hasSession) {
    const target = dashboardForRole(role);
    if (target) {
      return NextResponse.redirect(new URL(target, request.url));
    }
  }

  // ── Merchant subscription + store onboarding gates ────────────────────
  // Routes that require an active subscription
  const SUBSCRIPTION_REQUIRED_ROUTES = [
    '/merchant-overview', '/campaign', '/stores', '/customers',
    '/analytics', '/team', '/studio', '/lucky-draws',
  ];
  // Routes that additionally require at least one store
  const STORE_REQUIRED_ROUTES = [
    '/merchant-overview', '/campaign', '/customers', '/analytics', '/team', '/studio', '/lucky-draws',
  ];
  // Pages that are part of the onboarding/recovery flow — never redirect these
  // These routes are exempt from the subscription/store gates so merchants
  // can complete the onboarding or recovery flow even without a subscription/store.
  const ONBOARDING_BYPASS = [
    '/subscription-required', '/onboarding',
    '/billing', '/subscription', '/stores/create',
  ];

  const isMerchant = role === 'Merchant' && hasSession;
  const isOnboardingBypass = ONBOARDING_BYPASS.some(
    (p) => pathname === p || pathname.startsWith(p + '/'),
  );

  if (isMerchant && !isOnboardingBypass) {
    // Store gate runs first — a merchant must have at least one store before
    // anything else (subscription, campaigns, etc.) makes sense.
    const needsStore = STORE_REQUIRED_ROUTES.some(
      (p) => pathname === p || pathname.startsWith(p + '/'),
    );
    if (needsStore && merchantHasStore === '0') {
      return NextResponse.redirect(new URL('/stores/create', request.url));
    }

    // Subscription gate — only after the merchant has a store.
    const needsSub = SUBSCRIPTION_REQUIRED_ROUTES.some(
      (p) => pathname === p || pathname.startsWith(p + '/'),
    );
    if (needsSub && merchantHasSub === '0') {
      return NextResponse.redirect(new URL('/subscription-required', request.url));
    }
  }

  // ── Protect all merchant-overview / store / campaign / subscription pages ──────
  const isProtectedPage =
    pathname === '/dashboard' ||
    pathname === '/subscription-required' ||
    pathname.startsWith('/onboarding') ||
    pathname.startsWith('/merchant-overview') ||
    pathname.startsWith('/stores') ||
    pathname.startsWith('/campaign') ||
    pathname.startsWith('/campaigns') ||
    pathname.startsWith('/lucky-draws') ||
    pathname.startsWith('/analytics') ||
    pathname.startsWith('/customers') ||
    pathname.startsWith('/team') ||
    pathname.startsWith('/subscription') ||
    pathname.startsWith('/settings') ||
    pathname.startsWith('/billing') ||
    pathname.startsWith('/studio') ||
    pathname.startsWith('/privacy-policy');

  const isProtectedApi =
    pathname.startsWith('/api/dashboard') ||
    pathname.startsWith('/api/campaigns') ||
    pathname.startsWith('/api/lucky-draws') ||
    pathname.startsWith('/api/ranges') ||
    pathname.startsWith('/api/stores') ||
    pathname.startsWith('/api/inventory') ||
    pathname.startsWith('/api/redemptions') ||
    pathname.startsWith('/api/subscription');

  if (isProtectedPage || isProtectedApi) {
    if (!hasSession) {
      if (isProtectedApi) {
        return clearAuthCookies(
          NextResponse.json(
            { success: false, error: 'Unauthorized', data: null },
            { status: 401 },
          ),
        );
      }
      return clearAuthCookies(
        NextResponse.redirect(new URL(LOGIN_PATH, request.url)),
      );
    }
  }

  return hasRejectedToken
    ? clearAuthCookies(NextResponse.next(withHeaders))
    : NextResponse.next(withHeaders);
}

// ── Which requests the old matcher sent through middleware ────────────────
// Before Demo Mode, config.matcher listed only these paths. The matcher is now wider (the demo
// must see every request), so with the demo flag off anything outside this list passes straight
// through, untouched — production behaves exactly as before. `/x/:path*` in the old matcher
// covered `/x` itself as well as everything under it.
export const LEGACY_PREFIXES = [
  '/auth/login', '/auth/register', '/auth/signup',
  '/dashboard', '/merchant-overview', '/onboarding', '/stores',
  '/campaign', '/campaigns', '/lucky-draws', '/analytics', '/customers',
  '/team', '/subscription', '/settings', '/billing', '/studio', '/privacy-policy',
  '/api/dashboard', '/api/campaigns', '/api/lucky-draws', '/api/ranges', '/api/stores',
  '/api/inventory', '/api/redemptions', '/api/subscription',
];
// Listed without `/:path*`, so only the exact path.
export const LEGACY_EXACT = ['/subscription-required'];

export function isLegacyPath(pathname) {
  return LEGACY_EXACT.includes(pathname) || LEGACY_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

// ── Demo Mode (demo.thescratchx.com only: DEMO_MODE=true) ──────
// Only the Merchant panel and the public customer journey exist in the demo. Every other page
// goes back to the demo landing page and every other API is refused, whatever the cookies say.
function demoRefusal() {
  return NextResponse.json(
    { success: false, error: 'Not available in demo', data: null },
    { status: 403 },
  );
}

async function demoMiddleware(request) {
  const pathname = request.nextUrl.pathname;
  const isApi = matchesPrefix(pathname, '/api');

  const authTokenCookie = request.cookies.get('authToken')?.value;
  const sessionId = request.cookies.get('sessionId')?.value;
  const role = request.cookies.get('accountRole')?.value;
  const hasSession = await isValidAuthToken(authTokenCookie, sessionId);
  const hasRejectedToken = Boolean(authTokenCookie) && !hasSession;
  const finish = (response) => (hasRejectedToken ? clearAuthCookies(response) : response);

  // Only Merchant sessions exist in the demo. Any other role (or a forged accountRole cookie
  // on a Merchant session) is signed out. Route handlers still check the real role in the DB.
  if (hasSession && role !== 'Merchant') {
    if (isApi) {
      return clearAuthCookies(
        NextResponse.json({ success: false, error: 'Unauthorized', data: null }, { status: 401 }),
      );
    }
    return clearAuthCookies(
      pathname === DEMO_HOME ? NextResponse.next() : NextResponse.redirect(new URL(DEMO_HOME, request.url)),
    );
  }

  if (isApi) {
    if (!isDemoApiAllowed(pathname, request.method)) return finish(demoRefusal());
  } else {
    // No sign-up, login or marketing home in the demo: everyone starts on the landing page.
    if (pathname === '/' || matchesPrefix(pathname, '/auth')) {
      return finish(NextResponse.redirect(new URL(DEMO_HOME, request.url)));
    }
    if (!isDemoPageAllowed(pathname)) {
      return finish(NextResponse.redirect(new URL(DEMO_LOCKED_PATH, request.url)));
    }
    // A Merchant page without a session: pick a demo on the landing page (there is no login).
    if (!hasSession && DEMO_MERCHANT_PAGES.some((p) => matchesPrefix(pathname, p))) {
      return finish(NextResponse.redirect(new URL(DEMO_HOME, request.url)));
    }
  }

  // Allowed: the normal product rules still apply on top.
  if (isLegacyPath(pathname)) return legacyMiddleware(request);
  return finish(NextResponse.next());
}

export async function middleware(request) {
  if (IS_DEMO) {
    // Belt and braces with robots.txt and the page metadata: no demo response may be indexed.
    const response = await demoMiddleware(request);
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }
  if (!isLegacyPath(request.nextUrl.pathname)) return NextResponse.next();
  return legacyMiddleware(request);
}

// Runs on every request except Next's build assets, the static files at the top of /public
// (logos, favicon, manifest, robots) and /public/icons. The skip is deliberately narrow: a
// dotted path anywhere else (e.g. /api/admin/x.png into a dynamic [id] segment) still goes
// through, so it can't sneak past the demo rules.
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|__nextjs|icons/|[^/]+\\.(?:svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|css|js|map|txt|xml|webmanifest)$).*)',
  ],
};
