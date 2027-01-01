/**
 * POST /api/demo/login (phase 3). Signs a visitor in as a seeded demo Merchant, through the same
 * session + cookie code as password-login — proved here by handing the cookies it sets to the
 * real getLoginToken() and to the demo middleware.
 */
const mockJar = new Map();
jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name) => (mockJar.has(name) ? { name, value: mockJar.get(name).value } : undefined),
    getAll: () => [...mockJar].map(([name, c]) => ({ name, value: c.value })),
    set: (name, value, opts) => mockJar.set(name, { value, opts }),
    delete: (name) => mockJar.delete(name),
  }),
}));
// uuid ships ES modules only, which this Jest setup doesn't load; the session service uses v4 for device ids.
jest.mock('uuid', () => ({ v4: () => require('crypto').randomUUID() }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));

import mongoose from 'mongoose';
import { NextRequest } from 'next/server';

process.env.COOKIE_SECRET = 'demo-login-test-secret';

/** Fresh modules with DEMO_MODE on/off, sharing the test's connected mongoose. */
function load(demo) {
  const previous = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  const connected = require('mongoose');
  jest.doMock('mongoose', () => connected);
  const out = {};
  jest.isolateModules(() => {
    out.POST = require('@/app/api/demo/login/route').POST;
    out.getLoginToken = require('@/lib/auth').getLoginToken;
    out.middleware = require('@/middleware').middleware;
    out.Account = require('@/models/accountModel').default;
    out.Session = require('@/models/sessionModel').default;
    out.flags = require('@/lib/featureFlags');
    for (const name of ['Activation', 'Campaign', 'CreditLot', 'Entry', 'Ledger']) out[name] = require(`@/models/luckyDraw${name}Model`).default;
  });
  if (previous === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = previous;
  return out;
}

const demo = load(true);
const { Account, Session } = demo;

let ipSeq = 0;
const newIp = () => `10.0.0.${++ipSeq}`;
const login = (body, ip = newIp(), mod = demo) =>
  mod.POST(new Request('https://demo.thescratchx.com/api/demo/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130' },
    body: JSON.stringify(body),
  }));

let retailer;
// __tests__/setup.js empties every collection after each test, so the accounts are made per test.
beforeEach(async () => {
  retailer = await Account.create({ email: 'retailer@demo.thescratchx.com', role: 'Merchant', status: 'active', businessModel: 'Retail', firstName: 'Demo' });
  // A wholesaler that is not active, and an impostor with the persona email but another role, must never sign in.
  await Account.create({ email: 'wholesaler@demo.thescratchx.com', role: 'Merchant', status: 'suspended', businessModel: 'Wholesale' });
  mockJar.clear();
  delete process.env.DEMO_ACCESS_CODE;
});

it('does not exist with the demo flag off', async () => {
  const off = load(false);
  const res = await login({ persona: 'retailer' }, newIp(), off);
  expect(res.status).toBe(404);
  expect(mockJar.size).toBe(0);
});

it('signs in as the demo Retailer: the same cookies and session as a password login', async () => {
  const before = await Session.countDocuments({ accountId: retailer._id });
  const res = await login({ persona: 'retailer' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true, data: { persona: 'retailer' } });

  for (const name of ['authToken', 'sessionId', 'accountRole', 'merchantHasStore', 'merchantHasSub']) expect(mockJar.has(name)).toBe(true);
  expect(mockJar.get('accountRole').value).toBe('Merchant');
  expect(mockJar.get('merchantHasStore').value).toBe('1');
  expect(mockJar.get('merchantHasSub').value).toBe('1');
  expect(mockJar.get('authToken').opts).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });

  // A real, active Session with the device details password-login records.
  const session = await Session.findById(mockJar.get('sessionId').value).lean();
  expect(session).toMatchObject({ isActive: true, role: 'Merchant' });
  expect(String(session.accountId)).toBe(String(retailer._id));
  expect(await Session.countDocuments({ accountId: retailer._id })).toBe(before + 1);

  // The server-side auth check accepts it…
  const account = await demo.getLoginToken();
  expect(account.email).toBe('retailer@demo.thescratchx.com');

  // …and so does the demo middleware, for the Merchant pages and APIs.
  const cookie = [...mockJar].map(([k, v]) => `${k}=${v.value}`).join('; ');
  const page = await demo.middleware(new NextRequest('https://demo.thescratchx.com/merchant-overview', { headers: { cookie } }));
  expect(page.headers.get('x-middleware-next')).toBe('1');
  const api = await demo.middleware(new NextRequest('https://demo.thescratchx.com/api/stores', { headers: { cookie } }));
  expect(api.status).toBe(200);
});

it('refuses unknown demos, and demo accounts that are missing, inactive or not a Merchant', async () => {
  for (const persona of ['admin', '__proto__', 'toString', '', undefined]) {
    expect((await login({ persona })).status).toBe(400);
  }
  expect((await login({ persona: 'wholesaler' })).status).toBe(503); // suspended
  await Account.updateOne({ email: 'wholesaler@demo.thescratchx.com' }, { role: 'Super_Admin', status: 'active' });
  const res = await login({ persona: 'wholesaler' });
  expect(res.status).toBe(503);
  expect((await res.json()).error).toBe("This demo isn't set up yet. Please try again later.");
  expect(mockJar.size).toBe(0);
});

it('asks for the access code when DEMO_ACCESS_CODE is set, and stops guessing', async () => {
  process.env.DEMO_ACCESS_CODE = 'open-sesame';
  const ip = newIp();
  expect((await login({ persona: 'retailer' }, ip)).status).toBe(401);
  expect((await login({ persona: 'retailer', accessCode: 'wrong' }, ip)).status).toBe(401);
  expect(mockJar.size).toBe(0);
  expect((await login({ persona: 'retailer', accessCode: 'open-sesame' }, ip)).status).toBe(200);

  const guesser = newIp();
  for (let i = 0; i < 10; i++) expect((await login({ persona: 'retailer', accessCode: `guess${i}` }, guesser)).status).toBe(401);
  const blocked = await login({ persona: 'retailer', accessCode: 'open-sesame' }, guesser);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get('retry-after')).toMatch(/^\d+$/);
});

it('limits demo starts per IP', async () => {
  const ip = newIp();
  for (let i = 0; i < 30; i++) expect((await login({ persona: 'retailer' }, ip)).status).toBe(200);
  const res = await login({ persona: 'retailer' }, ip);
  expect(res.status).toBe(429);
  expect((await res.json()).success).toBe(false);
});

it('lets many people use the same demo account at once (no 3-device limit), without login notifications', async () => {
  await Session.deleteMany({ accountId: retailer._id });
  for (let i = 0; i < 6; i++) expect((await login({ persona: 'retailer' })).status).toBe(200);
  expect(await Session.countDocuments({ accountId: retailer._id, isActive: true })).toBe(6);
  expect(await mongoose.connection.db.collection('notifications').countDocuments({ ownerId: retailer._id })).toBe(0);
  const fresh = await Account.findById(retailer._id).lean();
  expect(fresh.lastLoginAt ?? null).toBeNull();
});

describe('the Lucky Draw add-on on the demo', () => {
  it('is switched on there and on the test site (beta_app), never on the live one (main)', () => {
    const on = (env = {}) => {
      Object.assign(process.env, env);
      try {
        return load(false).flags.LUCKY_DRAW_ADDON_ENABLED;
      } finally {
        for (const key of Object.keys(env)) delete process.env[key];
      }
    };
    expect(demo.flags.LUCKY_DRAW_ADDON_ENABLED).toBe(true);
    expect(on({ VERCEL_GIT_COMMIT_REF: 'beta_app' })).toBe(true);
    expect(on({ LUCKY_DRAW_ADDON: 'true' })).toBe(true);
    for (const env of [{}, { VERCEL_GIT_COMMIT_REF: 'main' }, { LUCKY_DRAW_ADDON: 'false' }]) expect(on(env)).toBe(false);
  });

  it('every Wholesaler demo starts with the activation card, without breaking one still going on', async () => {
    await Account.updateOne({ email: 'wholesaler@demo.thescratchx.com' }, { $set: { status: 'active' } });
    const wholesaler = await Account.findOne({ email: 'wholesaler@demo.thescratchx.com' });
    const id = () => new mongoose.Types.ObjectId();
    const activate = async (merchantId, minutesAgo) => {
      await demo.Activation.collection.insertOne({ merchantId, activatedAt: new Date(Date.now() - minutesAgo * 60000) });
      await demo.CreditLot.collection.insertOne({ merchantId, source: String(id()) });
      await demo.Ledger.collection.insertOne({ merchantId, lotId: id(), type: 'granted' });
      const campaignId = id();
      await demo.Campaign.collection.insertOne({ _id: campaignId, merchantId, name: 'Made in a demo' });
      await demo.Entry.collection.insertOne({ campaignId, drawId: id(), entryNumber: 1 });
    };
    const left = async (merchantId) => [await demo.Activation.countDocuments({ merchantId }), await demo.CreditLot.countDocuments({ merchantId }), await demo.Ledger.countDocuments({ merchantId }), await demo.Campaign.countDocuments({ merchantId })];
    await activate(wholesaler._id, 10);
    await activate(retailer._id, 600);
    expect((await login({ persona: 'wholesaler' })).status).toBe(200);
    expect(await left(wholesaler._id)).toEqual([1, 1, 1, 1]);

    await demo.Activation.collection.updateOne({ merchantId: wholesaler._id }, { $set: { activatedAt: new Date(Date.now() - 31 * 60000) } });
    expect((await login({ persona: 'retailer' })).status).toBe(200);
    expect(await left(wholesaler._id)).toEqual([1, 1, 1, 1]);
    expect((await login({ persona: 'wholesaler' })).status).toBe(200);
    expect(await left(wholesaler._id)).toEqual([0, 0, 0, 0]);
    // The Retailer keeps the add-on while it has draws, as they may be prepared for a demo.
    expect(await left(retailer._id)).toEqual([1, 1, 1, 1]);
    expect(await demo.Entry.countDocuments()).toBe(1);
    await demo.Campaign.collection.deleteMany({ merchantId: retailer._id });
    expect((await login({ persona: 'retailer' })).status).toBe(200);
    expect(await left(retailer._id)).toEqual([0, 0, 0, 0]);
  });
});
