// Leads in the network (contact details masked), with the pipeline counts.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { listNetworkLeads } from '@/lib/services/network/networkReadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listNetworkLeads(scope, {
      distributorId: params.get('distributorId') || undefined,
      salesExecutiveId: params.get('salesExecutiveId') || undefined,
      status: params.get('status') || undefined,
      q: params.get('q') || '',
      page: params.get('page'),
      limit: params.get('limit'),
    }));
  } catch (err) {
    return errorResponse(err);
  }
}
