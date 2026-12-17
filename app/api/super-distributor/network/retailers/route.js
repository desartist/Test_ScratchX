// Retailers in the network (contact details masked). ?tab=all|awaiting_first_campaign|renewals, ?distributorId=, ?salesExecutiveId=, ?territoryId=, ?q=, ?page=.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkRetailers } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listNetworkRetailers(scope, {
      distributorId: params.get('distributorId') || undefined,
      salesExecutiveId: params.get('salesExecutiveId') || undefined,
      territoryId: params.get('territoryId') || undefined,
      tab: params.get('tab') || 'all',
      q: params.get('q') || '',
      page: params.get('page'),
      limit: params.get('limit'),
    }));
  } catch (err) {
    return errorResponse(err);
  }
}
