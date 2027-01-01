/**
 * Demo: GET /demo/lucky-draw/[campaignId] — the landing page's Lucky Draw customer link. It mints
 * a fresh live-QR token (as the store screen would) and forwards to the entry page, so the visitor
 * gets the full production flow instead of "Scan to Enter". Off outside the demo.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));

import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { createCampaign, createStoresFor, newId } from '../../helpers/luckyDrawFixtures';

/** The route with DEMO_MODE on/off, sharing the test's connected mongoose. */
function loadRoute(demo) {
  const previous = process.env.DEMO_MODE;
  if (demo) process.env.DEMO_MODE = 'true';
  else delete process.env.DEMO_MODE;
  const connected = require('mongoose');
  jest.doMock('mongoose', () => connected);
  let GET;
  jest.isolateModules(() => {
    GET = require('@/app/demo/lucky-draw/[campaignId]/route').GET;
  });
  if (previous === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = previous;
  return GET;
}

const open = (GET, id) =>
  GET(new NextRequest(`http://localhost:3100/demo/lucky-draw/${id}`), { params: Promise.resolve({ campaignId: String(id) }) });

describe('demo Lucky Draw customer link', () => {
  it('forwards to the entry page with a live-QR token that the verify step accepts', async () => {
    const campaign = await createCampaign();
    const res = await open(loadRoute(true), campaign._id);

    expect(res.status).toBe(302);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const to = new URL(res.headers.get('location'));
    expect(to.pathname).toBe(`/lucky-draw/${campaign._id}`);
    const token = to.searchParams.get('token');
    expect(token).toBeTruthy();

    const { verifyQrAccess } = require('@/lib/services/luckyDraw/verificationService');
    const access = await verifyQrAccess({ campaignId: String(campaign._id), token, ip: 'test', sessionId: 'session-1' });
    expect(access).toMatchObject({ mode: 'dynamic_qr', store: { storeId: String(campaign.assignedStores[0].storeId) } });
  });

  it('gives every visitor their own code and never changes the store screen’s', async () => {
    const campaign = await createCampaign();
    const { currentQrCode } = require('@/lib/services/luckyDraw/qrCodeService');
    const { verifyQrAccess } = require('@/lib/services/luckyDraw/verificationService');
    const ids = { campaignId: campaign._id, storeId: campaign.assignedStores[0].storeId };
    const onScreen = await currentQrCode(ids);
    const GET = loadRoute(true);
    for (const sessionId of ['visitor-1', 'visitor-2']) {
      const token = new URL((await open(GET, campaign._id)).headers.get('location')).searchParams.get('token');
      await expect(verifyQrAccess({ campaignId: String(campaign._id), token, ip: 'test', sessionId })).resolves.toMatchObject({ mode: 'dynamic_qr' });
    }
    expect(String((await currentQrCode(ids))._id)).toBe(String(onScreen._id));
  });

  it('skips a store that is not taking entries', async () => {
    const campaign = await createCampaign({
      assignedStores: [
        { storeId: newId(), storeName: 'Closed', storeCode: 'C1', address: 'x', city: 'Mumbai', state: 'MH', pincode: '400001', status: 'inactive' },
        { storeId: newId(), storeName: 'Open', storeCode: 'O1', address: 'y', city: 'Thane', state: 'MH', pincode: '400601', status: 'active' },
      ],
    }, { withStores: false });
    await createStoresFor(campaign);
    const to = new URL((await open(loadRoute(true), campaign._id)).headers.get('location'));
    const { verifyQrAccess } = require('@/lib/services/luckyDraw/verificationService');
    const access = await verifyQrAccess({ campaignId: String(campaign._id), token: to.searchParams.get('token'), ip: 'test', sessionId: 'session-2' });
    expect(access.store.storeName).toBe('Open');
  });

  it('a draw that is not open goes to the entry page without a token (the page says why)', async () => {
    const campaign = await createCampaign({ status: 'ended' });
    const to = new URL((await open(loadRoute(true), campaign._id)).headers.get('location'));
    expect(to.pathname).toBe(`/lucky-draw/${campaign._id}`);
    expect(to.searchParams.has('token')).toBe(false);
    // Unknown id: same
    const unknown = new URL((await open(loadRoute(true), new mongoose.Types.ObjectId())).headers.get('location'));
    expect(unknown.searchParams.has('token')).toBe(false);
  });

  it('does not exist outside the demo', async () => {
    const campaign = await createCampaign();
    expect((await open(loadRoute(false), campaign._id)).status).toBe(404);
  });
});
