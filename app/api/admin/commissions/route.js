// Super_Admin: everyone with commission, by earner — pending (to approve), approved, paid, and
// what is ready to pay (approved, not in a payout). ?status=pending|ready|all
import { ok, errorResponse, requireSuperAdmin } from '@/lib/network/http';
import { commissionQueue } from '@/lib/services/network/payoutService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const status = new URL(request.url).searchParams.get('status') || 'pending';
    return ok({ earners: await commissionQueue({ status }) });
  } catch (err) {
    return errorResponse(err);
  }
}
