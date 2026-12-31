/** Plan & Usage, the entry history and the messages about entries: what each state shows. */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn() }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }) => require('react').createElement('a', { href, ...rest }, children) }));
jest.mock('next/image', () => ({ __esModule: true, default: ({ src }) => require('react').createElement('img', { src }) }));
const mockHistory = jest.fn();
jest.mock('@tanstack/react-query', () => ({ useInfiniteQuery: () => mockHistory() }));
jest.mock('@/components/auth/AuthContext', () => ({ useAuthContext: () => ({ account: { id: 'm1' } }) }));
const mockStatus = jest.fn();
const mockCard = jest.fn();
jest.mock('@/hooks/queries/useLuckyDrawAddonQuery', () => ({ useLuckyDrawAddonQuery: () => mockStatus() }));
jest.mock('@/hooks/queries/useLuckyDrawCardQuery', () => ({ useLuckyDrawCardQuery: (options) => mockCard(options) }));
jest.mock('@/app/(dashboard)/lucky-draws/luckyDraws.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));
jest.mock('@/components/luckyDraw/addon/addon.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));
jest.mock('@/components/luckyDraw/addon/usage.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));

import React from 'react';
import { renderToString } from 'react-dom/server';
import EntriesNotice from '@/components/luckyDraw/addon/EntriesNotice';
import UsagePage from '@/app/(dashboard)/lucky-draws/usage/page';
import HistoryPage from '@/app/(dashboard)/lucky-draws/usage/history/page';
import { entriesMessage } from '@/lib/luckyDraw/addonText';

const flags = jest.requireMock('@/lib/featureFlags');
const text = (el) => renderToString(el).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const free = (left, more = {}) => ({ granted: 100, used: 100 - left, left, lastDay: '2027-04-29', expired: false, ...more });
const status = (state, more = {}) => ({ state, offer: { freeEntries: 100, freeDays: 30 }, pricing: null, paidLeft: 0, paidBought: 0, ...more });
const show = (data, card = { state: 'none', draw: null, more: 0 }) => {
  mockStatus.mockReturnValue({ data, error: null, refetch: jest.fn() });
  mockCard.mockReturnValue({ data: card });
};
beforeEach(() => {
  flags.LUCKY_DRAW_ADDON_ENABLED = true;
});

it.each([
  ['plenty left', status('active', { free: free(21) }), null],
  ['a fifth left', status('active', { free: free(20) }), 'Only 20 free entries left.'],
  ['one left', status('active', { free: free(1) }), 'Only 1 free entry left.'],
  ['few free ones, but paid ones too', status('active', { free: free(3), paidLeft: 50, paidBought: 50 }), null],
  ['all used', status('no_credits', { free: free(0) }), "You've used all 100 free entries."],
  ['all used, then expired', status('no_credits', { free: free(0, { expired: true }) }), "You've used all 100 free entries."],
  ['expired with some unused', status('no_credits', { free: free(0, { used: 62, expired: true }) }), 'Your free entry allowance has expired.'],
  ['paid ones used up too', status('no_credits', { free: free(0), paidBought: 50 }), 'No entries available. Add entries to continue.'],
  ['a retailer without a limit', status('unlimited'), null],
  ['not activated', status('eligible'), null],
  ['still loading', undefined, null],
])('message: %s', (_, data, words) => expect(entriesMessage(data)?.text ?? null).toBe(words));

describe('the message on other pages', () => {
  it('leads to Plan & Usage', () => {
    show(status('active', { free: free(7) }));
    expect(text(<EntriesNotice />)).toBe('Only 7 free entries left. View Plan & Usage');
    expect(renderToString(<EntriesNotice />)).toContain('href="/lucky-draws/usage"');
  });

  it('on the dashboard is not said twice when the QR card already says it', () => {
    show(status('no_credits', { free: free(0) }), { state: 'open' });
    expect(text(<EntriesNotice on="dashboard" />)).toBe('');
    expect(text(<EntriesNotice />)).toContain("You've used all 100 free entries.");
    show(status('no_credits', { free: free(0) }));
    expect(text(<EntriesNotice on="dashboard" />)).toContain("You've used all 100 free entries.");
    show(status('active', { free: free(7) }), { state: 'open' });
    expect(text(<EntriesNotice on="dashboard" />)).toContain('Only 7');
    // It only reads what the card loaded.
    for (const [options] of mockCard.mock.calls) expect(options).toEqual({ enabled: false });
  });
});

describe('Plan & Usage', () => {
  it('shows what is left, used, and until when, and offers a first draw', () => {
    show(status('active', { free: free(64) }));
    const page = text(<UsagePage />);
    expect(page).toMatch(/Plan & Usage .*Active Free allowance 64 \/ 100 Free entries remaining 36 used 64 available Valid until 29 Apr 2027 Paid entries Available balance 0 .*No live Lucky Draw .*Create Campaign View entry history Confirmed entries stay saved after free validity ends\./);
    expect(page).toContain('Contact support');
    expect(page).not.toMatch(/Purchase|to be confirmed/i);
    expect(renderToString(<UsagePage />)).toContain('width:64%');
  });

  it('shows the active draw, and what was left when the free entries ended', () => {
    show(status('no_credits', { free: free(0, { used: 62, expired: true }) }), { state: 'open', draw: { id: 'd1', name: 'Diwali Draw', endDate: '2027-05-20T10:00:00Z' } });
    const page = text(<UsagePage />);
    expect(page).toMatch(/No entries left Your free entry allowance has expired\. Contact support .*0 \/ 100 .*62 used 0 available Ended on 29 Apr 2027 · 38 entries not used .*Diwali Draw Entries close 20 May/);
    expect(renderToString(<UsagePage />)).toContain('href="/lucky-draws/d1"');
  });

  it('is not for others: no balance without a limit, and the add-on page for who has not activated', () => {
    show(status('unlimited', { untilDay: '2027-08-05' }));
    expect(text(<UsagePage />)).toContain('without an entry limit until 5 Aug 2027');
    show(status('eligible'));
    expect(text(<UsagePage />)).toContain('Loading');
    mockStatus.mockReturnValue({ data: undefined, error: { status: 403 } });
    expect(text(<UsagePage />)).toContain('Only the account owner can do this');
  });
});

it('the history shows entries added and each customer entry', () => {
  const items = [
    { id: '1', at: '2027-04-09T09:12:00Z', change: -1, kind: 'paid', entry: { code: 'SX-2K27-482100', customerName: 'Asha Verma', drawId: 'd1', drawName: 'Diwali Draw', storeName: 'Main Store' } },
    { id: '2', at: '2027-04-08T09:12:00Z', change: -1, kind: 'free', entry: null },
    { id: '3', at: '2027-03-31T09:12:00Z', change: 100, kind: 'free', entry: null },
  ];
  mockHistory.mockReturnValue({ data: { pages: [{ items, next: 'x' }] }, hasNextPage: true });
  expect(text(<HistoryPage />)).toMatch(/Entry history Asha Verma SX-2K27-482100 · Main Store Diwali Draw .* −1 Paid Customer entry .* −1 Free 100 entries added .* \+100 Free Show more/);
  mockHistory.mockReturnValue({ data: { pages: [{ items: [], next: null }] } });
  expect(text(<HistoryPage />)).toContain('Nothing here yet.');
});

it('while the add-on is switched off there are no pages and no messages', () => {
  flags.LUCKY_DRAW_ADDON_ENABLED = false;
  show(status('no_credits', { free: free(0) }));
  expect(renderToString(<EntriesNotice />)).toBe('');
  for (const Page of [UsagePage, HistoryPage]) expect(() => renderToString(<Page />)).toThrow('NEXT_NOT_FOUND');
});
