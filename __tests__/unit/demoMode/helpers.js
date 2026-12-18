/**
 * Shared helpers for the Demo Mode middleware tests: build requests with real (HMAC-signed)
 * session cookies, load middleware with the demo flag on or off, and reduce a middleware
 * response to everything the browser would see.
 */
import { createHmac } from 'crypto';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

export const COOKIE_SECRET = 'test-cookie-secret-for-demo-mode';
const signed = (sessionId, secret = COOKIE_SECRET) => createHmac('sha256', secret).update(sessionId).digest('hex');

/** Cookie sets used across the tests. */
export const COOKIE_CASES = {
  none: {},
  merchant: { authToken: signed('s-merchant'), sessionId: 's-merchant', accountRole: 'Merchant', merchantHasStore: '1', merchantHasSub: '1' },
  merchantNoStore: { authToken: signed('s-m2'), sessionId: 's-m2', accountRole: 'Merchant', merchantHasStore: '0', merchantHasSub: '0' },
  merchantNoSub: { authToken: signed('s-m3'), sessionId: 's-m3', accountRole: 'Merchant', merchantHasStore: '1', merchantHasSub: '0' },
  distributor: { authToken: signed('s-dist'), sessionId: 's-dist', accountRole: 'Distributor' },
  superAdmin: { authToken: signed('s-admin'), sessionId: 's-admin', accountRole: 'Super_Admin' },
  forgedToken: { authToken: 'f'.repeat(64), sessionId: 's-forged', accountRole: 'Super_Admin' },
  // A real session from app.thescratchx.com: signed with production's COOKIE_SECRET, not the demo's.
  otherSecret: { authToken: signed('s-prod', 'production-secret'), sessionId: 's-prod', accountRole: 'Merchant' },
};

export function makeRequest(path, { method = 'GET', cookies = {} } = {}) {
  const headers = new Headers();
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookie) headers.set('cookie', cookie);
  return new NextRequest(new URL(path, 'https://demo.thescratchx.com'), { method, headers });
}

/** Loads middleware.js fresh with NEXT_PUBLIC_DEMO_MODE set (or unset). */
export function loadMiddleware(demo) {
  const previous = process.env.NEXT_PUBLIC_DEMO_MODE;
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = 'true';
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  let mod;
  jest.isolateModules(() => { mod = require('@/middleware'); });
  if (previous === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
  else process.env.NEXT_PUBLIC_DEMO_MODE = previous;
  return mod;
}

export const matches = (config, path) => unstable_doesMiddlewareMatch({ config, url: path });

/**
 * What the browser and the app see from one request: 'PASS' when the request goes on untouched
 * (middleware didn't run, or returned a bare next()), otherwise status, headers and body.
 */
export async function outcome(mod, path, opts) {
  if (!matches(mod.config, path)) return 'PASS';
  const res = await mod.middleware(makeRequest(path, opts));
  const headers = [...res.headers.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (res.status === 200 && headers.length === 1 && headers[0][0] === 'x-middleware-next') return 'PASS';
  return { status: res.status, headers, body: await res.text() };
}
