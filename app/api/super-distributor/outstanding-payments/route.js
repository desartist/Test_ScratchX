// GET: plan payments in the network still unpaid 24 hours after checkout — only when ScratchX
// authorized this Super Distributor (profile.canViewOutstandingPayments). Many are abandoned
// checkouts. Super_Admin may view with ?superDistributorId= (same authorization).
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { outstandingPayments } from '@/lib/services/network/forecastService';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    return ok(await outstandingPayments(scope));
  } catch (err) {
    return errorResponse(err);
  }
}
