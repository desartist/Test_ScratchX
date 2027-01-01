// The repo's .babelrc uses Babel's classic JSX runtime, so a file with JSX that does not
// `import React` throws "React is not defined" at render time. Lint and unit tests of the
// helpers cannot see that, so this server-renders every Lucky Draw page once.
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: '64b0c0c0c0c0c0c0c0c0c0c0', campaignId: '64b0c0c0c0c0c0c0c0c0c0c0' }),
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams('campaign=64b0c0c0c0c0c0c0c0c0c0c0'),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
jest.mock('next/link', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
  };
});
// Jest has no CSS transform in this repo: every class name just echoes its key.
jest.mock('@/app/(dashboard)/lucky-draws/luckyDraws.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(client)/lucky-draw/[campaignId]/terms/terms.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(client)/lucky-draw/[campaignId]/entry.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(client)/lucky-draw/[campaignId]/reveal/reveal.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/common/Modal.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/Sheet.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
// The list and detail pages use the Campaign pages' card, tabs, search and badge styles.
jest.mock('@/app/(dashboard)/lucky-draws/list.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/[id]/detail.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/redeem/redeem.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/calculator/calculator.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/[id]/pick/pick.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/qr/live/live.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/entryReveal.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/addon/addon.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/addon/usage.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/wizard.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/panels.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/entriesTable.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/customer/FollowUs.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/customer/CustomerPageShell.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/customer/CustomerTicket.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/luckyDraw/LuckyDrawCard.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/dashboard/Badge.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/dashboard/FilterTabs.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/dashboard/SearchBar.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/dashboard/CampaignCardMenu.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/ui/SkeletonCard.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/components/ui/Snackbar.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));

const React = require('react');
const { renderToString } = require('react-dom/server');

const pages = [
  ['merchant list', '@/app/(dashboard)/lucky-draws/page', 'Search lucky draws'],
  ['new campaign form', '@/app/(dashboard)/lucky-draws/new/page', 'Create Lucky Draw'],
  ['prize calculator', '@/app/(dashboard)/lucky-draws/calculator/page', 'Prize calculator'],
  ['live reveal (owner)', '@/app/(dashboard)/lucky-draws/[id]/live/page', 'Loading'],
  ['public reveal', '@/app/(client)/lucky-draw/[campaignId]/reveal/page', 'Loading'],
  ['campaign detail', '@/app/(dashboard)/lucky-draws/[id]/page', 'Loading'],
  ['pick winners', '@/app/(dashboard)/lucky-draws/[id]/pick/page', 'Loading'],
  ['live QR screen', '@/app/(dashboard)/lucky-draws/qr/live/page', 'Loading the QR'],
  ['redeem', '@/app/(dashboard)/lucky-draws/redeem/page', 'Redeem prizes'],
  ['customer terms', '@/app/(client)/lucky-draw/[campaignId]/terms/page', 'Loading'],
  ['staff entries', '@/app/(dashboard)/lucky-draws/entries/page', 'Lucky Draw entries'],
  ['customer entry', '@/app/(client)/lucky-draw/[campaignId]/page', 'Loading'],
];

describe('Lucky Draw pages', () => {
  it.each(pages)('server-renders the %s page without throwing', (_name, modulePath, expectedText) => {
    const Page = require(modulePath).default;
    expect(renderToString(React.createElement(Page))).toContain(expectedText);
  });

  it("the ticket screen shows the retailer's social links (and nothing when there are none)", () => {
    const EntryReveal = require('@/components/luckyDraw/EntryReveal').default;
    const entered = { entryCode: 'SX-123456', storeName: 'Jinam Mobile', campaignName: 'Diwali Draw' };
    const links = [{ id: 'instagram', label: 'Follow on Instagram', href: 'https://instagram.com/jinam' }];

    const html = renderToString(React.createElement(EntryReveal, { entered, startRevealed: true, socialLinks: links }));
    expect(html).toContain('Follow us for offers &amp; updates');
    expect(html).toContain('href="https://instagram.com/jinam"');
    expect(html).toContain('rel="noopener noreferrer"');

    const bare = renderToString(React.createElement(EntryReveal, { entered, startRevealed: true }));
    expect(bare).not.toContain('Follow us');
  });

  it('the ticket shows the ticket number on top, the draw date and the entry details', () => {
    const EntryReveal = require('@/components/luckyDraw/EntryReveal').default;
    const entered = {
      entryCode: 'SX-2K26-738234', storeName: 'Test Store', storeCity: 'Dhankot', campaignName: 'New Year Bonanza', customerName: 'Asha Verma',
      customerMobile: '9876543210', billAmount: 16000, drawDate: '2026-12-31T14:30:00.000Z', registeredAt: '2026-12-28T05:14:00.000Z',
    };
    const html = renderToString(React.createElement(EntryReveal, { entered, startRevealed: true }));
    expect(html).toMatch(/Your Lucky Draw Ticket<\/div><div[^>]*>SX-2K26-738234</);
    expect(html).not.toContain('Lucky Draw Entry');
    for (const text of ['New Year Bonanza', 'Draw Date', 'Powered by', '31 Dec 2026', 'Asha Verma', '******3210', 'Dhankot', '₹16,000', 'What happens next', 'Registering does not mean you have won a prize.']) expect(html).toContain(text);
    expect(html).not.toContain('9876543210');
    // "We've sent this ticket" only when it really went, and only where it went.
    expect(html).not.toMatch(/sent this ticket/);
    const emailed = renderToString(React.createElement(EntryReveal, { entered: { ...entered, emailSent: true }, startRevealed: true }));
    expect(emailed).toMatch(/sent this ticket to your (<!-- -->)?email/);
    expect(emailed).not.toContain('WhatsApp');
    const both = renderToString(React.createElement(EntryReveal, { entered: { ...entered, emailSent: true, whatsappSent: true }, startRevealed: true }));
    expect(both).toMatch(/sent this ticket to your (<!-- -->)?WhatsApp and email/);

    // Only what is known is shown.
    const short = renderToString(React.createElement(EntryReveal, { entered: { entryNumber: 12, storeName: 'Test Store' }, startRevealed: true }));
    expect(short).toContain('#12');
    for (const text of ['Draw Date', 'Bill amount', 'Registered<']) expect(short).not.toContain(text);
  });

  it('answers not-found instead of rendering while the flag is off', () => {
    jest.resetModules();
    jest.doMock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: false }));
    const FreshReact = require('react');
    const { renderToString: render } = require('react-dom/server');
    const Page = require('@/app/(dashboard)/lucky-draws/page').default;

    expect(() => render(FreshReact.createElement(Page))).toThrow('NEXT_NOT_FOUND');
  });
});
