/**
 * DEMO_ variables: the demo stores its values as DEMO_MONGODB_URI, DEMO_JWT_SECRET… (no clash with
 * the shared Vercel variables) and they replace the plain names only when DEMO_MODE=true.
 */
import { createHmac } from 'crypto';
import { applyDemoEnv, DEMO_ENV_KEYS, getCookieSecret } from '@/lib/demoMode';

describe('applyDemoEnv', () => {
  it('replaces the shared values with the DEMO_ ones when DEMO_MODE=true', () => {
    const env = {
      DEMO_MODE: 'true',
      MONGODB_URI: 'mongodb://shared/scratchx_dev',
      DEMO_MONGODB_URI: 'mongodb://demo/scratchx_demo',
      JWT_SECRET: 'shared', DEMO_JWT_SECRET: 'demo-only',
      COOKIE_SECRET: 'shared-cookie', // no DEMO_ copy: left alone
      DEMO_OTP_PROVIDER: '', // empty: ignored
      OTP_PROVIDER: 'twilio',
    };
    expect(applyDemoEnv(env)).toEqual(['MONGODB_URI', 'JWT_SECRET']);
    expect(env).toMatchObject({
      MONGODB_URI: 'mongodb://demo/scratchx_demo', JWT_SECRET: 'demo-only',
      COOKIE_SECRET: 'shared-cookie', OTP_PROVIDER: 'twilio',
    });
  });

  it('does nothing without DEMO_MODE=true (production and beta are untouched)', () => {
    for (const mode of [undefined, 'false', '1']) {
      const env = { DEMO_MODE: mode, MONGODB_URI: 'prod', DEMO_MONGODB_URI: 'demo' };
      expect(applyDemoEnv(env)).toEqual([]);
      expect(env.MONGODB_URI).toBe('prod');
    }
  });

  it('only touches the listed names (other DEMO_ settings keep their meaning)', () => {
    const env = { DEMO_MODE: 'true', DEMO_ACCESS_CODE: 'abc', DEMO_BASE_URL: 'x' };
    applyDemoEnv(env);
    expect(env.ACCESS_CODE).toBeUndefined();
    expect(env.BASE_URL).toBeUndefined();
    expect(DEMO_ENV_KEYS).not.toContain('MODE');
  });

  it('covers every variable the demo deployment sets', () => {
    expect(DEMO_ENV_KEYS).toEqual(expect.arrayContaining([
      'MONGODB_URI', 'COOKIE_SECRET', 'JWT_SECRET', 'JWT_REFRESH_SECRET', 'JWT_RESET_SECRET',
      'LUCKY_DRAW_TOKEN_SECRET', 'CRON_SECRET', 'APP_URL', 'API_URL', 'CLIENT_URL',
      'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'OTP_PROVIDER', 'PAYMENT_TEST_MODE', 'MONGOOSE_AUTO_INDEX',
    ]));
  });
});

// The dev server can reset process.env while it runs, which undid the start-up copy: demo logins
// were signed with the plain COOKIE_SECRET and the middleware (DEMO_COOKIE_SECRET) rejected them.
describe('demo login keeps working after process.env is reset', () => {
  const base = { DEMO_MODE: 'true', COOKIE_SECRET: 'shared-cookie', DEMO_COOKIE_SECRET: 'demo-cookie' };

  it('getCookieSecret uses the same rule as the middleware, whatever COOKIE_SECRET says now', () => {
    expect(getCookieSecret({ ...base })).toBe('demo-cookie'); // not applied yet / reset
    const env = { ...base };
    applyDemoEnv(env);
    expect(getCookieSecret(env)).toBe('demo-cookie');
    expect(getCookieSecret({ COOKIE_SECRET: 'shared-cookie', DEMO_COOKIE_SECRET: 'demo-cookie' })).toBe('shared-cookie'); // not the demo
    expect(getCookieSecret({ DEMO_MODE: 'true', COOKIE_SECRET: 'shared-cookie' })).toBe('shared-cookie'); // no demo secret set
  });

  it('a token signed at login verifies in the middleware even after a reset', () => {
    const env = { ...base };
    applyDemoEnv(env);
    env.COOKIE_SECRET = 'shared-cookie'; // what the reset did
    const sign = (secret) => createHmac('sha256', secret).update('session-1').digest('hex');
    const middlewareSecret = (env.DEMO_MODE === 'true' && env.DEMO_COOKIE_SECRET) || env.COOKIE_SECRET; // middleware.js
    expect(sign(getCookieSecret(env))).toBe(sign(middlewareSecret));
  });

  it('applying again restores the DEMO_ values (connectDB calls it on every connection)', () => {
    const env = { ...base, MONGODB_URI: 'mongodb://shared/x', DEMO_MONGODB_URI: 'mongodb://demo/scratchx_demo' };
    applyDemoEnv(env);
    Object.assign(env, { COOKIE_SECRET: 'shared-cookie', MONGODB_URI: 'mongodb://shared/x' }); // reset
    applyDemoEnv(env);
    expect(env).toMatchObject({ COOKIE_SECRET: 'demo-cookie', MONGODB_URI: 'mongodb://demo/scratchx_demo' });
  });
});
