import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/connectDB';
import { IS_DEMO } from '@/lib/demoMode';
import { loadOpenCampaign, assertStoreTakesEntries } from '@/lib/services/luckyDraw/entryGate';
import { createQrCode } from '@/lib/services/luckyDraw/qrCodeService';
import { liveQrToken } from '@/lib/luckyDraw/tokens';

export const dynamic = 'force-dynamic';

/**
 * Demo only: the Lucky Draw customer journey from the landing page (its QR and "Open on this
 * device"). In a real store the customer scans the store screen's live QR, which works for one
 * customer only — the landing page's own QR can't carry one. So the landing page links here,
 * and this makes a fresh live QR for the draw's first store that takes entries (its own, so the
 * store screen's code doesn't change), then sends the visitor to the entry page with it. From there it is the
 * production flow: mobile + email → code (the demo code, no email sent) → details → ticket.
 *
 * If the draw isn't open or has no store taking entries, the entry page (without a token)
 * explains why. Not available outside the demo (404).
 */
export async function GET(request, { params }) {
  if (!IS_DEMO) return new Response(null, { status: 404 });

  const { campaignId } = await params;
  const page = new URL(`/lucky-draw/${encodeURIComponent(campaignId)}`, request.url);
  try {
    await connectDB();
    const campaign = await loadOpenCampaign(campaignId, new Date(), 'qr');
    for (const store of campaign.assignedStores || []) {
      if (store.status !== 'active') continue;
      try {
        await assertStoreTakesEntries(campaign, store.storeId);
        const code = await createQrCode({ campaignId: campaign._id, storeId: store.storeId, source: 'demo' });
        page.searchParams.set('token', liveQrToken(code._id));
        break;
      } catch {
        // This store isn't taking entries: try the next one.
      }
    }
  } catch {
    // Not found / not open: the entry page shows the reason.
  }

  const response = NextResponse.redirect(page, 302);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
