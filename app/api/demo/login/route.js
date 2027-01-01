import { cookies } from 'next/headers';
import { connectDB } from '@/lib/connectDB';
import Account from '@/models/accountModel';
import { setAuthSession } from '@/lib/setAuthSession';
import { createSession } from '@/lib/services/sessionManagementService';
import { getLocationFromIP } from '@/lib/services/geolocationService';
import { authCookieOptions } from '@/lib/authCookieOptions';
import { enforce, assertBelow, hit, clientIp } from '@/lib/rateLimit';
import { secretMatches } from '@/lib/cronAuth';
import { IS_DEMO, DEMO_PERSONAS } from '@/lib/demoMode';
import { offerActivationAgain } from '@/lib/demo/luckyDrawAddonDemo';

/**
 * POST /api/demo/login — demo.thescratchx.com only (404 everywhere else).
 *
 * Body: { persona: 'retailer' | 'wholesaler', accessCode? }
 *
 * Signs the visitor in as one of the seeded demo Merchant accounts, with no password. When
 * DEMO_ACCESS_CODE is set, the code must match first. The session and cookies are made by the
 * same building blocks /api/auth/password-login uses (createSession → setAuthSession), so the
 * rest of the app sees an ordinary Merchant login. Two deliberate differences:
 *   • no device limit — many prospects share one demo account at the same time, and the
 *     3-device limit would sign them out of each other's demos;
 *   • no "New login detected" notification and no login stamps on the account, so the demo
 *     data doesn't fill up with logins.
 */

const ATTEMPTS = [30, 10 * 60 * 1000]; // demo starts per IP per 10 minutes
const WRONG_CODES = [10, 15 * 60 * 1000]; // wrong access codes per IP per 15 minutes

const fail = (status, error, headers) =>
  Response.json({ success: false, error, data: null }, { status, headers });

export async function POST(request) {
  if (!IS_DEMO) return new Response(null, { status: 404 });

  try {
    await connectDB();
    const ip = clientIp(request);
    await enforce(`demo-login:${ip}`, ATTEMPTS);

    const body = await request.json().catch(() => null);
    const persona = typeof body?.persona === 'string' ? body.persona : '';
    if (!Object.hasOwn(DEMO_PERSONAS, persona)) return fail(400, 'Unknown demo.');

    const expectedCode = process.env.DEMO_ACCESS_CODE;
    if (expectedCode) {
      const key = `demo-login-code:${ip}`;
      await assertBelow(key, WRONG_CODES);
      if (!secretMatches(body?.accessCode, expectedCode)) {
        await hit(key, WRONG_CODES[1]);
        return fail(401, "That access code isn't right.");
      }
    }

    const account = await Account.findOne({
      email: DEMO_PERSONAS[persona].email,
      role: 'Merchant',
      status: 'active',
    });
    if (!account) return fail(503, "This demo isn't set up yet. Please try again later.");

    // A demo starts with the Lucky Draw activation card, also when an earlier one activated it.
    await offerActivationAgain(account._id, { withDraws: persona === 'wholesaler' }).catch((err) => console.error('[demo login] activation not reset:', err));

    // Same session creation as password-login (device details + location), and the same
    // fallback: if that fails, setAuthSession creates a plain session itself.
    let session = null;
    try {
      const userAgent = String(request.headers.get('user-agent') || '').trim();
      const location = await getLocationFromIP(ip);
      session = await createSession(account._id, account.role, ip, userAgent, location);
    } catch (err) {
      console.error('[demo login] session creation error:', err);
    }
    await setAuthSession(account, session);

    // The seeded demo Merchants always have stores and an active plan: open the gates directly.
    const cookieStore = await cookies();
    const gateCookie = authCookieOptions({ httpOnly: false });
    cookieStore.set('merchantHasStore', '1', gateCookie);
    cookieStore.set('merchantHasSub', '1', gateCookie);

    return Response.json({ success: true, data: { persona } });
  } catch (err) {
    if (err?.statusCode === 429) {
      return fail(429, err.message, err.retryAfterSeconds ? { 'Retry-After': String(err.retryAfterSeconds) } : undefined);
    }
    console.error('[demo login] failed:', err);
    return fail(500, "Couldn't start the demo. Please try again.");
  }
}
