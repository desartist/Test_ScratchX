/**
 * DEMO_ variables: the demo stores its values as DEMO_MONGODB_URI, DEMO_JWT_SECRET… (no clash with
 * the shared Vercel variables) and they replace the plain names only when DEMO_MODE=true.
 */
import { applyDemoEnv, DEMO_ENV_KEYS } from '@/lib/demoMode';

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
