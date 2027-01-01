/** The platform notice: everywhere it waits for the current version; on the demo it never locks anyone out. */
jest.mock('@/components/policy/PlatformNoticeModal.module.css', () => ({ __esModule: true, default: new Proxy({}, { get: (_t, k) => String(k) }) }));

function show(demo, platformNotice) {
  const before = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  let html;
  jest.isolateModules(() => {
    jest.doMock('@/components/auth/AuthContext', () => ({ useAuthContext: () => ({ account: { role: 'Merchant', platformNotice }, refreshAccount: () => {} }) }));
    const React = require('react');
    html = require('react-dom/server').renderToString(React.createElement(require('@/components/policy/PlatformNoticeModal').default));
  });
  if (before === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = before;
  return html;
}
const OLD = { accepted: true, version: '2026-07-04' };

it('never shows on the demo, whatever its sample accounts accepted', () => {
  for (const notice of [OLD, null]) expect(show(true, notice)).toBe('');
});

it('still asks real retailers to accept the new version, once', () => {
  const { PLATFORM_NOTICE_VERSION } = require('@/lib/platformNoticeContent');
  for (const notice of [OLD, null]) expect(show(false, notice)).toContain('I Agree');
  expect(show(false, { accepted: true, version: PLATFORM_NOTICE_VERSION })).toBe('');
});
