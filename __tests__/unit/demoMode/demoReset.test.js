/**
 * /api/demo/reset — the nightly reseed of demo.thescratchx.com. 404 everywhere else, 401 without
 * the cron secret, and one reset at a time. (The seed itself is tested in seedDemo.test.js.)
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
const mockSeedDemo = jest.fn(async () => ({ database: 'scratchx_demo', personas: {} }));
jest.mock('@/lib/demo/seedDemo', () => ({ seedDemo: (...args) => mockSeedDemo(...args) }));

function load(demo) {
  const previous = process.env.NEXT_PUBLIC_DEMO_MODE;
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = 'true';
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  const connected = require('mongoose');
  jest.doMock('mongoose', () => connected);
  let route;
  jest.isolateModules(() => { route = require('@/app/api/demo/reset/route'); });
  if (previous === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
  else process.env.NEXT_PUBLIC_DEMO_MODE = previous;
  return route;
}

const call = (route, { method = 'GET', secret } = {}) =>
  route[method](new Request('https://demo.thescratchx.com/api/demo/reset', {
    method,
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  }));

beforeEach(() => {
  mockSeedDemo.mockClear();
  process.env.CRON_SECRET = 'nightly-secret';
});
afterAll(() => { delete process.env.CRON_SECRET; });

it('does not exist with the demo flag off — even with the right secret', async () => {
  const route = load(false);
  expect((await call(route, { secret: 'nightly-secret' })).status).toBe(404);
  expect((await call(route, { method: 'POST', secret: 'nightly-secret' })).status).toBe(404);
  expect(mockSeedDemo).not.toHaveBeenCalled();
});

it('needs the cron secret', async () => {
  const route = load(true);
  expect((await call(route)).status).toBe(401);
  expect((await call(route, { secret: 'wrong' })).status).toBe(401);
  delete process.env.CRON_SECRET; // no secret configured: closed, never open
  expect((await call(route, { secret: 'undefined' })).status).toBe(401);
  expect(mockSeedDemo).not.toHaveBeenCalled();
});

it('reseeds with the secret, and skips a second call inside the same few minutes', async () => {
  const route = load(true);
  const res = await call(route, { secret: 'nightly-secret' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true, data: { database: 'scratchx_demo', personas: {} } });
  expect(mockSeedDemo).toHaveBeenCalledTimes(1);

  const again = await call(route, { method: 'POST', secret: 'nightly-secret' });
  expect(again.status).toBe(200);
  expect((await again.json()).data.skipped).toMatch(/already|last few minutes/);
  expect(mockSeedDemo).toHaveBeenCalledTimes(1);
});

it('reports a failed seed as 500', async () => {
  mockSeedDemo.mockRejectedValueOnce(new Error('Refusing to seed: database "scratchx_pro" is not a demo database'));
  const route = load(true);
  const res = await call(route, { secret: 'nightly-secret' });
  expect(res.status).toBe(500);
  expect((await res.json()).error).toContain('Refusing to seed');
});
