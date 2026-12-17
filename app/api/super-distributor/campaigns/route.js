// GET: the network campaign monitor (read-only; counts only, no shopper data).
// ?tab=active|upcoming|paused|completed&kind=all|instant_win|lucky_draw&distributorId=&merchantId=&q=&page=&limit=
// Super_Admin may view a network read-only with ?superDistributorId=.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkCampaigns } from '@/lib/services/network/campaignMonitor';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const p = new URL(request.url).searchParams;
    return ok(
      await listNetworkCampaigns(scope, {
        tab: p.get('tab') || 'active',
        kind: p.get('kind') || 'all',
        distributorId: p.get('distributorId') || undefined,
        merchantId: p.get('merchantId') || undefined,
        q: p.get('q') || '',
        page: p.get('page'),
        limit: p.get('limit'),
      })
    );
  } catch (err) {
    return errorResponse(err);
  }
}
