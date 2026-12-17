// The Super Distributor's region and appointment term.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { getNetworkRegion } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await getNetworkRegion(scope));
  } catch (err) {
    return errorResponse(err);
  }
}
