// One distributor in the network: counts, territories, Sales Executives, lead pipeline, recent retailers (masked).
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { getNetworkDistributor } from '@/lib/services/network/networkReadService';

export async function GET(request, context) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await getNetworkDistributor(scope, (await context.params).id));
  } catch (err) {
    return errorResponse(err);
  }
}
