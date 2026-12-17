// The network's acquisition funnel: leads that reached each stage, lost, new paying retailers per month.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { leadFunnel } from '@/lib/services/network/networkLeadService';

export async function GET(request) {
  try {
    const { error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await leadFunnel(scope));
  } catch (err) {
    return errorResponse(err);
  }
}
