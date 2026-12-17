// GET: the Super Distributor's region as a tree (state → cities / pincode territories → distributor),
// with retailer and lead counts. Super_Admin may view a network read-only with ?superDistributorId=.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { territoryMap } from '@/lib/services/network/territoryTools';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await territoryMap(scope));
  } catch (err) {
    return errorResponse(err);
  }
}
