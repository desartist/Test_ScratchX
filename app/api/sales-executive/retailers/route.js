// "My Retailers": the retailers this Sales Executive owns (assigned by their Distributor),
// with plan, renewal date and campaign counts. Same read as the network screens.
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { getNetworkScope } from '@/lib/services/network/scope';
import { listNetworkRetailers } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { account, error } = await requireRoles(['Sales_Executive'], 'Only Sales Executives have this list');
    if (error) return error;
    const scope = await getNetworkScope(account);
    const p = new URL(request.url).searchParams;
    return ok(await listNetworkRetailers(scope, { tab: p.get('tab') || 'all', q: p.get('q') || '', page: p.get('page'), limit: p.get('limit') }));
  } catch (err) {
    return errorResponse(err);
  }
}
