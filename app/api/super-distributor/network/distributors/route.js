// Distributors in the Super Distributor's network, with counts.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkDistributors } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listNetworkDistributors(scope, { q: params.get('q') || '', status: params.get('status') || '' }));
  } catch (err) {
    return errorResponse(err);
  }
}
