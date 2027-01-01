/**
 * The Lucky Draw QR card on the retailer's dashboard: which draw it shows (GET /api/lucky-draws/active)
 * and how it looks in each state.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

// Jest has no CSS transform in this repo: every class name just echoes its key.
jest.mock('@/components/dashboard/smart/LuckyDrawQrCard.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('@/app/(dashboard)/lucky-draws/luckyDraws.module.css', () => new Proxy({}, { get: (_target, key) => String(key) }));
jest.mock('next/link', () => {
  const { createElement } = require('react');
  return { __esModule: true, default: ({ href, children, ...rest }) => createElement('a', { href, ...rest }, children) };
});

import React from 'react';
import { renderToString } from 'react-dom/server';
import { requireAuth } from '@/lib/auth';
import { GET } from '@/app/api/lucky-draws/active/route';
import LuckyDrawQrCardView from '@/components/dashboard/smart/LuckyDrawQrCardView';
import { campaignData, createCampaign, createEntry, createOpenDraw, newId, DAY } from '../../helpers/luckyDrawFixtures';

const from = (days) => new Date(Date.now() + days * DAY);
let merchantId;
beforeEach(() => {
  merchantId = newId();
  requireAuth.mockResolvedValue({ account: { _id: merchantId, role: 'Merchant' }, error: null });
});
const read = async () => {
  const res = await GET();
  return { status: res.status, ...(await res.json()) };
};
const make = (name, extra = {}) => createCampaign({ merchantId, name, ...extra });

describe('GET /api/lucky-draws/active', () => {
  it('gives the open draw with its active stores, and nothing about customers', async () => {
    const [on, off] = campaignData().assignedStores.concat(campaignData().assignedStores);
    const draw = await make('2027 Welcome Offer', { assignedStores: [on, { ...off, storeName: 'Closed Store', status: 'inactive' }] });
    await createEntry(draw, await createOpenDraw(draw), { customerPhone: '9812345678', customerEmail: 'asha@example.com' });
    const res = await read();
    expect(new Date(res.data.draw.drawDate)).toEqual(draw.revealDate || draw.endDate);
    expect(res).toMatchObject({ status: 200, data: { state: 'open', more: 0, draw: { id: String(draw._id), name: '2027 Welcome Offer', stores: [{ storeId: String(on.storeId), storeName: 'Main Store', city: 'Mumbai' }] } } });
    expect(res.data.draw.stores).toHaveLength(1);
    expect(JSON.stringify(res)).not.toMatch(/9812345678|asha|address|latitude/);
  });

  it('says when it opens later, and has nothing without an active draw', async () => {
    expect((await read()).data).toEqual({ state: 'none', draw: null, more: 0 });
    // Drafts, paused and finished draws, and draws only waiting for their winners are not active.
    await make('Draft', { status: 'draft' });
    await make('Over', { status: 'ended' });
    await make('Waiting for winners', { startDate: from(-9), endDate: from(-1) });
    await make('Paused', { status: 'paused' });
    expect((await read()).data).toEqual({ state: 'none', draw: null, more: 0 });
    await make('Later', { startDate: from(3), endDate: from(9) });
    expect((await read()).data).toMatchObject({ state: 'scheduled', draw: { name: 'Later' } });
  });

  it('with several active draws from before the rule, shows the last started open one and counts the others', async () => {
    await make('Older', { startDate: from(-9) });
    await make('Newer', { startDate: from(-2) });
    await make('Later', { startDate: from(3), endDate: from(9) });
    expect((await read()).data).toMatchObject({ state: 'open', more: 2, draw: { name: 'Newer' } });
  });

  it('is only for the retailer, and only about their own draws', async () => {
    await createCampaign({ name: "Someone else's" });
    expect((await read()).data.state).toBe('none');
    for (const role of ['Store_Staff', 'Store_Manager', 'Manager', 'Distributor']) {
      requireAuth.mockResolvedValue({ account: { _id: merchantId, role }, error: null });
      expect((await read()).status).toBe(403);
    }
    requireAuth.mockResolvedValue({ error: Response.json({ success: false, error: 'Sign in' }, { status: 401 }) });
    expect((await read()).status).toBe(401);
  });
});

describe('the card', () => {
  const stores = [{ storeId: 's1', storeName: 'Main Store', city: 'Mumbai' }];
  const draw = { id: 'd1', name: '2027 Welcome Offer', startDate: '2027-01-02T04:30:00Z', endDate: '2027-02-01T10:00:00Z', drawDate: '2027-02-01T20:00:00Z', stores };
  const qr = { qrCodeId: 'q1', dataUrl: 'data:image/svg+xml,x' };
  const show = (card, live = { qr }, props = {}) => renderToString(React.createElement(LuckyDrawQrCardView, { card: { state: 'open', draw, more: 0, ...card }, live, storeId: 's1', ...props }));

  it('shows the live QR, as in the picture', () => {
    const html = show({});
    for (const text of ['Lucky Draw QR', '2027 Welcome Offer', 'Ready to scan', 'Scan to enter', 'src="data:image/svg+xml,x"', 'A new code appears for the next entry.', 'Full Screen']) expect(html).toContain(text);
    expect(html).toMatch(/Draw: (<!-- -->)?2 Feb 2027/); // 1:30 am on the 2nd in India
    // An answer from before the date was sent: the card still shows, without it.
    expect(show({ draw: { ...draw, drawDate: undefined } })).not.toContain('Draw: ');
    expect(html).toContain('href="/lucky-draws/qr/live?campaign=d1&amp;store=s1"');
    expect(html).not.toMatch(/ld-card-store|more Lucky Draw/); // one store: no picker
  });

  it('says a customer scanned, that it is reconnecting, or why nobody can enter', () => {
    expect(show({}, { qr, scanned: true })).toContain('Scanned!');
    expect(show({}, { qr, stale: true, problem: { kind: 'offline' } })).toContain('Reconnecting…');
    const closed = show({}, { qr, problem: { kind: 'closed', title: 'Entries are paused', text: 'Not open' } });
    expect(closed).toContain('Entries are paused');
    expect(closed).not.toMatch(/data:image|Ready to scan/);
  });

  it('offers a store picker when the draw runs at several, and counts other active draws', () => {
    const html = show({ more: 1, draw: { ...draw, stores: [...stores, { storeId: 's2', storeName: 'Bandra', city: null }] } });
    expect(html).toContain('ld-card-store');
    expect(html).toContain('Main Store, Mumbai');
    expect(html).toMatch(/1(<!-- -->)? more Lucky Draw(<!-- -->)? is/);
  });

  it('has no QR before entries open, only when they open', () => {
    const later = show({ state: 'scheduled' });
    expect(later).toMatch(/Entries open on .*2 Jan/);
    expect(later).not.toContain('data:image');
  });
});
