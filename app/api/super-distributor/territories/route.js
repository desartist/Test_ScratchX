// Territories in the Super Distributor's region, with their distributor.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkTerritories } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await listNetworkTerritories(scope));
  } catch (err) {
    return errorResponse(err);
  }
}
