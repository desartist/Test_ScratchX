// Sales Executives in the network, with retailer and lead counts. ?distributorId= narrows it.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkSalesExecutives } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listNetworkSalesExecutives(scope, { distributorId: params.get('distributorId') || undefined }));
  } catch (err) {
    return errorResponse(err);
  }
}
