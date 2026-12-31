/** The Lucky Draw add-on's banner and activation screens: what each state shows, and nothing while it is off. */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));
let mockSearch = '';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }) => require('react').createElement('a', { href, ...rest }, children) }));
jest.mock('next/image', () => ({ __esModule: true, default: ({ src }) => require('react').createElement('img', { src }) }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ setQueryData: jest.fn() }) }));
jest.mock('@/components/auth/AuthContext', () => ({ useAuthContext: () => ({ account: { id: 'm1' } }) }));
const mockQuery = jest.fn();
jest.mock('@/hooks/queries/useLuckyDrawAddonQuery', () => ({ luckyDrawAddonQueryKey: (id) => ['addon', id], useLuckyDrawAddonQuery: () => mockQuery() }));
jest.mock('@/app/(dashboard)/lucky-draws/luckyDraws.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));
jest.mock('@/components/luckyDraw/addon/addon.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));
jest.mock('@/components/dashboard/smart/LuckyDrawAddonBanner.module.css', () => new Proxy({}, { get: (_t, k) => String(k) }));

import fs from 'fs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import Banner from '@/components/dashboard/smart/LuckyDrawAddonBanner';
import { ActivatedScreen, CodeScreen } from '@/components/luckyDraw/addon/AddonScreens';
import AddonPage from '@/app/(dashboard)/lucky-draws/addon/page';
import TermsPage from '@/app/(dashboard)/lucky-draws/addon/terms/page';
import { clock, dayLabel, priceLine } from '@/lib/luckyDraw/addonText';

const mockFlags = jest.requireMock('@/lib/featureFlags');

// Not the usual 100 and 30, so a number written in the page instead of taken from the offer would show.
const offer = { version: 1, lastDay: '2027-05-01', freeEntries: 75, freeDays: 20, termsVersion: '2027-05' };
const status = (state, more = {}) => ({ state, offer, pricing: null, phone: '+91 ••••• ••210', businessName: 'Sharma Store', ...more });
const text = (el) => renderToString(el).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const show = (data, error = null) => mockQuery.mockReturnValue({ data, error, refetch: jest.fn(), isFetching: false });

beforeEach(() => {
  mockSearch = '';
  mockFlags.LUCKY_DRAW_ADDON_ENABLED = true;
  mockQuery.mockReset();
});

describe('dashboard banner', () => {
  it('shows the offer to a retailer who can activate it', () => {
    show(status('eligible'));
    expect(text(<Banner />)).toMatch(/New add-on Lucky Draw is here! 75 free entries Valid for 20 days after activation Activate by 1 May 2027 Explore Lucky Draw/);
    expect(renderToString(<Banner />)).toContain('href="/lucky-draws/addon"');
  });

  it.each(['active', 'no_credits', 'unlimited', 'not_open', 'offer_closed', 'no_plan', 'unavailable'])('shows nothing in state %s', (state) => {
    show(status(state));
    expect(renderToString(<Banner />)).toBe('');
  });

  it('never gets in the way of the dashboard while loading or when it fails', () => {
    show(undefined);
    expect(renderToString(<Banner />)).toBe('');
    show(undefined, Object.assign(new Error('x'), { status: 500 }));
    expect(renderToString(<Banner />)).toBe('');
  });
});

describe('activation page', () => {
  it('starts with the offer', () => {
    show(status('eligible'));
    const page = text(<AddonPage />);
    for (const words of ['Start your Lucky Draw', '75 Free entries', '20 days From activation', 'Activate for free by 1 May 2027', "We'll tell you the price before you buy.", 'View offer terms', 'Activate for Free', 'No activation charge']) expect(page).toContain(words);
    expect(page).not.toMatch(/to be confirmed/i);
  });

  it('shows the number locked, or sends to Settings when there is none', () => {
    mockSearch = 'step=number';
    show(status('eligible'));
    expect(text(<AddonPage />)).toMatch(/Step 1 of 2 .*••••• ••210.*Sharma Store.*Get Verification Code/);
    expect(renderToString(<AddonPage />)).not.toContain('<input');
    show(status('eligible', { phone: null }));
    const none = text(<AddonPage />);
    expect(none).toContain('Add your mobile number in Settings first.');
    expect(none).not.toContain('Get Verification Code');
  });

  it('goes back to the number when the code step is opened without a code on its way', () => {
    mockSearch = 'step=code';
    show(status('eligible'));
    expect(text(<AddonPage />)).toContain('Step 1 of 2');
  });

  it.each([
    ['unlimited', { untilDay: '2027-08-05' }, /without an entry limit until 5 Aug 2027/],
    // Theirs is Plan & Usage; the page moves on there.
    ['active', {}, /Loading/],
    ['no_credits', {}, /Loading/],
    ['not_open', {}, /has not started yet/],
    ['offer_closed', {}, /This free offer has ended/],
    ['no_plan', {}, /See Plans/],
    ['unavailable', {}, /can’t be activated right now/],
  ])('in state %s offers nothing to activate', (state, more, words) => {
    mockSearch = 'step=number';
    show(status(state, more));
    const page = text(<AddonPage />);
    expect(page).toMatch(words);
    expect(page).not.toMatch(/Activate for Free|Get Verification Code/);
  });

  it('tells a manager to ask the owner, and lets a failed load be tried again', () => {
    show(undefined, Object.assign(new Error('Only the store owner can do this'), { status: 403 }));
    expect(text(<AddonPage />)).toContain('Please ask the owner to activate Lucky Draw.');
    show(undefined, Object.assign(new Error('Something went wrong.'), { status: 500 }));
    expect(text(<AddonPage />)).toMatch(/Something went wrong\. .*Try Again/);
  });

  it('activates only with six digits and the terms accepted', () => {
    const button = (props) =>
      renderToString(<CodeScreen phone="x" freeEntries={75} code="" agreed={false} secondsLeft={0} busy="" onCode={() => {}} onAgreed={() => {}} {...props} />).match(/<button type="submit"[^>]*>/)[0];
    expect(button({ code: '123456', agreed: true })).not.toContain('disabled');
    for (const props of [{ code: '12345', agreed: true }, { code: '123456' }, { code: '123456', agreed: true, busy: 'activate' }]) expect(button(props)).toContain('disabled');
  });
});

it('right after activating it shows what was added and until when', () => {
  const page = text(<ActivatedScreen status={status('active', { free: { granted: 75, left: 75, lastDay: '2027-05-20' } })} />);
  expect(page).toMatch(/Lucky Draw Activated! .*Active 75 Free entries added Valid until 20 May 2027 20 days Use your free entries within 20 days\..*Create Your First Lucky Draw Go to Dashboard/);
});

it('the terms page says it is a draft until the owner approves the text', () => {
  show(status('eligible'));
  const page = text(<TermsPage />);
  expect(page).toContain("Draft: these terms are waiting for ScratchX");
  expect(page).toMatch(/75 free entries.*20 days.*Version 2027-05/);
});

it('while the add-on is switched off there is no banner and no page', () => {
  mockFlags.LUCKY_DRAW_ADDON_ENABLED = false;
  show(status('eligible'));
  expect(renderToString(<Banner />)).toBe('');
  expect(() => renderToString(<AddonPage />)).toThrow('NEXT_NOT_FOUND');
  expect(() => renderToString(<TermsPage />)).toThrow('NEXT_NOT_FOUND');
  expect(mockQuery).not.toHaveBeenCalled();
});

it('writes days, prices and the countdown', () => {
  expect([dayLabel('2027-03-31'), dayLabel(null)]).toEqual(['31 Mar 2027', '—']);
  expect([clock(24), clock(60), clock(0)]).toEqual(['00:24', '01:00', '00:00']);
  expect(priceLine({ ratePaise: 550, taxPercent: 18 })).toBe('Additional entries cost ₹5.5 each + 18% GST.');
  expect(priceLine({ ratePaise: 500, taxPercent: 0 })).toBe('Additional entries cost ₹5 each.');
});

it('has its picture', () => expect(fs.existsSync('public/lucky-draw/addon-gifts.webp')).toBe(true));
