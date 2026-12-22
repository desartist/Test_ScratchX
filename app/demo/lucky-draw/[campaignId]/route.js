import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/connectDB';
import { IS_DEMO } from '@/lib/demoMode';
import { loadOpenCampaign, assertStoreTakesEntries } from '@/lib/services/luckyDraw/entryGate';
import { dynamicQrToken } from '@/lib/luckyDraw/tokens';

export const dynamic = 'force-dynamic';

/**
 * Demo only: the Lucky Draw customer journey from the landing page (its QR and "Open on this
 * device"). In a real store the customer scans the store screen's live QR, which changes every
 * 30 seconds — a QR printed on the landing page can't carry one. So the landing page links here,
 * and this mints a fresh live-QR token for the draw's first store that takes entries, exactly as
 * the store screen would, then sends the visitor to the entry page with it. From there it is the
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
        page.searchParams.set('token', dynamicQrToken(campaign._id, store.storeId).token);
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
