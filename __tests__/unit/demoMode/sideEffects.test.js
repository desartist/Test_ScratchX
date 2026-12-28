/**
 * Demo Mode phase 4: nothing leaves demo.thescratchx.com. With the flag on, no email (nodemailer),
 * SMS (Twilio / SNS) or WhatsApp goes out — even when those are configured — sends report success
 * so demo flows carry on, and every one-time code is 123456. With the flag off, nothing changes.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('ioredis', () => jest.fn(() => ({ get: async () => null, setex: async () => 'OK', on: () => {} })));

import mongoose from 'mongoose';

process.env.COOKIE_SECRET = process.env.COOKIE_SECRET || 'side-effects-test-secret';

const mockSendMail = jest.fn(async () => ({ messageId: 'real-smtp-id' }));
const mockCreateTransport = jest.fn(() => ({ sendMail: mockSendMail, verify: async () => true }));
const mockTwilioCreate = jest.fn(async () => ({ sid: 'SM-real' }));

/** Fresh modules with DEMO_MODE on/off; real SMTP and Twilio are spies. */
function load(demo, paths) {
  const previous = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  const connected = require('mongoose');
  jest.doMock('mongoose', () => connected);
  jest.doMock('nodemailer', () => ({ createTransport: mockCreateTransport }));
  jest.doMock('twilio', () => () => ({ messages: { create: mockTwilioCreate } }), { virtual: true });
  const out = {};
  jest.isolateModules(() => {
    for (const [key, path] of Object.entries(paths)) out[key] = require(path);
  });
  if (previous === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = previous;
  return out;
}

/** Runs `fn` as production with SMTP and Twilio configured — the worst case for the demo. */
async function asConfiguredProduction(fn) {
  const saved = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASS: 'p', OTP_PROVIDER: 'twilio' });
  try {
    return await fn();
  } finally {
    for (const key of ['NODE_ENV', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'OTP_PROVIDER']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

let logSpy;
beforeEach(() => {
  mockSendMail.mockClear();
  mockCreateTransport.mockClear();
  mockTwilioCreate.mockClear();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => logSpy.mockRestore());

describe('email', () => {
  it('in the demo never builds an SMTP transport or sends, and reports success', async () => {
    await asConfiguredProduction(async () => {
      const { email } = load(true, { email: '@/lib/emailService' });
      const res = await email.sendEmail('priya@example.com', 'luckyDrawEntry', { campaignName: 'Diwali', entryCode: 'SX-2K26-123456' });
      expect(res.success).toBe(true);
      expect(res.messageId).toMatch(/^demo-/);
      await email.sendTeamMemberInviteEmail('new.staff@example.com', 'Asha', 'Store_Staff', 'Main Store');
    });
    expect(mockCreateTransport).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
    const logged = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('[demo] email not sent (demo mode) to p***@example.com');
    expect(logged).not.toContain('priya@example.com'); // logs never hold the full address
  });

  it('with the flag off sends through SMTP exactly as before', async () => {
    await asConfiguredProduction(async () => {
      const { email } = load(false, { email: '@/lib/emailService' });
      const res = await email.sendEmail('priya@example.com', 'luckyDrawEntry', { campaignName: 'Diwali', entryCode: 'SX-2K26-654321' });
      expect(res).toEqual({ success: true, messageId: 'real-smtp-id' });
    });
    expect(mockCreateTransport).toHaveBeenCalledTimes(1);
    expect(mockSendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'priya@example.com' }));
  });
});

describe('SMS (Lucky Draw notices and the OTP provider)', () => {
  it('in the demo nothing reaches Twilio, and the send counts as done', async () => {
    await asConfiguredProduction(async () => {
      const { notifier, provider } = load(true, { notifier: '@/lib/services/luckyDraw/notifier', provider: '@/lib/otpProvider' });
      expect((await notifier.sendSms('9876543210', 'You won!')).success).toBe(true);
      expect((await notifier.sendEmail('winner@example.com', 'luckyDrawWinner', {})).success).toBe(true);
      expect((await provider.sendOTP('+919876543210', '123456')).success).toBe(true);
      expect((await provider.sendTwilio('+919876543210', 'hi')).success).toBe(true);
      expect((await provider.sendAWSSNS('+919876543210', 'hi')).success).toBe(true);
    });
    expect(mockTwilioCreate).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(logSpy.mock.calls.map((c) => c.join(' ')).join('\n')).not.toContain('9876543210');
  });

  it('with the flag off, production without an SMS provider still refuses as before', async () => {
    const saved = process.env.NODE_ENV;
    const savedProvider = process.env.OTP_PROVIDER; // .env may set one
    process.env.NODE_ENV = 'production';
    delete process.env.OTP_PROVIDER;
    try {
      const { notifier } = load(false, { notifier: '@/lib/services/luckyDraw/notifier' });
      await expect(notifier.sendSms('9876543210', 'You won!')).rejects.toThrow('SMS provider is not configured');
      const savedSmtp = process.env.SMTP_HOST;
      delete process.env.SMTP_HOST;
      expect(await notifier.sendEmail('winner@example.com', 'luckyDrawWinner', {})).toMatchObject({ success: false });
      if (savedSmtp !== undefined) process.env.SMTP_HOST = savedSmtp;
    } finally {
      process.env.NODE_ENV = saved;
      if (savedProvider !== undefined) process.env.OTP_PROVIDER = savedProvider;
    }
  });
});

describe('one-time codes', () => {
  it('login OTPs are 123456 in the demo and random otherwise', async () => {
    const { otp } = load(true, { otp: '@/lib/otpService' });
    await otp.default.generateOTP('+919876543210', 'Login');
    const saved = await mongoose.connection.db.collection('otps').findOne({ phone: '+919876543210' });
    expect(saved.code).toBe('123456');
    expect((await otp.default.verifyOTP('+919876543210', '123456')).isVerified).toBe(true);

    // Outside the demo the code goes through the configured provider: use the console one here
    // (other test files in the same Jest worker may have left OTP_PROVIDER set to twilio).
    const savedProvider = process.env.OTP_PROVIDER;
    process.env.OTP_PROVIDER = 'console';
    try {
      const off = load(false, { otp: '@/lib/otpService' });
      const codes = new Set();
      for (let i = 0; i < 5; i++) {
        await mongoose.connection.db.collection('otps').deleteMany({});
        await off.otp.default.generateOTP(`+91987654321${i}`, 'Login');
        codes.add((await mongoose.connection.db.collection('otps').findOne({})).code);
      }
      expect(codes.size).toBeGreaterThan(1);
    } finally {
      if (savedProvider === undefined) delete process.env.OTP_PROVIDER;
      else process.env.OTP_PROVIDER = savedProvider;
    }
  });

  it('the Lucky Draw entry code is 123456 in the demo, works without WhatsApp, and nothing is sent', async () => {
    const campaignId = new mongoose.Types.ObjectId();
    jest.doMock('@/lib/services/luckyDraw/entryGate', () => ({
      ...jest.requireActual('@/lib/services/luckyDraw/entryGate'),
      loadOpenCampaign: async () => ({ _id: campaignId, name: 'Diwali Bumper Draw', status: 'active' }),
    }));
    const saved = process.env.NODE_ENV;
    const savedKey = process.env.WHATSAPP_API_KEY; // .env may set one
    process.env.NODE_ENV = 'production'; // production without WhatsApp: refused outside the demo
    delete process.env.WHATSAPP_API_KEY;
    try {
      const { codes } = load(true, { codes: '@/lib/services/luckyDraw/emailOtpService' });
      const sent = await codes.sendEntryCode({ campaignId: String(campaignId), phone: '9876543210', email: 'priya@example.com', ip: '10.1.1.1' });
      expect(sent.sentTo).toBeDefined();
      await codes.verifyEntryCode({ campaignId, phone: '9876543210', email: 'priya@example.com', code: '123456' });

      const off = load(false, { codes: '@/lib/services/luckyDraw/emailOtpService' });
      await expect(off.codes.sendEntryCode({ campaignId: String(campaignId), phone: '9876543211', email: 'ravi@example.com', ip: '10.1.1.2' }))
        .rejects.toMatchObject({ code: 'WHATSAPP_FAILED' });
    } finally {
      process.env.NODE_ENV = saved;
      if (savedKey !== undefined) process.env.WHATSAPP_API_KEY = savedKey;
      jest.dontMock('@/lib/services/luckyDraw/entryGate');
    }
    expect(mockSendMail).not.toHaveBeenCalled();
  });
});

describe('WhatsApp', () => {
  it('opens nothing in the demo, and opens wa.me otherwise', () => {
    const open = jest.fn();
    // In the browser the flag comes from the page (app/layout.js writes window.__SX_DEMO_MODE__).
    global.window = { open, __SX_DEMO_MODE__: true };
    try {
      load(true, { wa: '@/lib/utils/whatsapp' }).wa.openWhatsApp('+91 98765 43210', 'Hello');
      expect(open).not.toHaveBeenCalled();
      global.window = { open };
      load(false, { wa: '@/lib/utils/whatsapp' }).wa.openWhatsApp('+91 98765 43210', 'Hello');
      expect(open).toHaveBeenCalledWith('https://wa.me/919876543210?text=Hello', '_blank');
    } finally {
      delete global.window;
    }
  });
});

describe('the demo flag', () => {
  it('the server reads DEMO_MODE; the browser reads the flag the page writes (never a server variable)', () => {
    expect(load(true, { m: '@/lib/demoMode' }).m.IS_DEMO).toBe(true);
    expect(load(false, { m: '@/lib/demoMode' }).m.IS_DEMO).toBe(false);
    global.window = {};
    try {
      expect(load(true, { m: '@/lib/demoMode' }).m.IS_DEMO).toBe(false); // DEMO_MODE alone doesn't reach the browser
      global.window = { __SX_DEMO_MODE__: true };
      expect(load(false, { m: '@/lib/demoMode' }).m.IS_DEMO).toBe(true);
    } finally {
      delete global.window;
    }
  });

  it('the layout writes the flag into the page only on the demo', () => {
    const cssMock = () => ({});
    jest.doMock('@/app/layout.module.css', cssMock);
    jest.doMock('@/app/globals.css', cssMock);
    jest.doMock('@/app/fontNumbers.css', cssMock);
    // Only the <head> matters here: the app's providers (router, auth, queries) become pass-throughs.
    const passThrough = ({ children }) => children;
    jest.doMock('@/components/auth/AuthProvider', () => ({ AuthProvider: passThrough }));
    jest.doMock('@/components/subscription/SubscriptionContext', () => ({ SubscriptionProvider: passThrough }));
    jest.doMock('@/components/providers/QueryProvider', () => ({ __esModule: true, default: passThrough }));
    const render = (demo) => {
      const { l, React, server } = load(demo, { l: '@/app/layout', React: 'react', server: 'react-dom/server' });
      return server.renderToStaticMarkup(React.createElement(l.default, null, 'x'));
    };
    expect(render(true)).toContain('window.__SX_DEMO_MODE__=true;');
    expect(render(false)).not.toContain('__SX_DEMO_MODE__');
  });
});

describe('search engines', () => {
  it('robots.txt shuts out crawlers in the demo and does not exist otherwise', () => {
    expect(load(true, { r: '@/app/robots' }).r.default()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    expect(() => load(false, { r: '@/app/robots' }).r.default()).toThrow();
  });

  it('pages are noindex in the demo; unchanged otherwise', () => {
    const cssMock = () => ({});
    jest.doMock('@/app/layout.module.css', cssMock);
    jest.doMock('@/app/globals.css', cssMock);
    jest.doMock('@/app/fontNumbers.css', cssMock);
    expect(load(true, { l: '@/app/layout' }).l.metadata.robots).toEqual({ index: false, follow: false, googleBot: { index: false, follow: false } });
    expect(load(false, { l: '@/app/layout' }).l.metadata.robots).toEqual({ index: true, follow: true, googleBot: { index: true, follow: true } });
  });

  it('every demo response carries X-Robots-Tag; production responses do not', async () => {
    const { NextRequest } = require('next/server');
    const req = () => new NextRequest('https://demo.thescratchx.com/scan/abc');
    const on = load(true, { m: '@/middleware' }).m;
    expect((await on.middleware(req())).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await on.middleware(new NextRequest('https://demo.thescratchx.com/billing'))).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const off = load(false, { m: '@/middleware' }).m;
    expect((await off.middleware(req())).headers.get('x-robots-tag')).toBeNull();
  });
});
