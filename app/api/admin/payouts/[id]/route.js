// Super_Admin: move a payout one step. { action: submit|approve|process|complete|fail|cancel,
// reason, paymentMethod? (approve: bank_transfer|upi), utrNumber? (complete) }. Audited.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { movePayout } from '@/lib/services/network/payoutService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const { from, to, payout } = await movePayout(account, id, body.action, { reason, paymentMethod: body.paymentMethod, utrNumber: body.utrNumber });
    await logAdminAction({
      account,
      module: 'Payments',
      action: `Payout ${payout.payoutId}: ${from} → ${to}`,
      request,
      targetType: 'DistributorPayout',
      targetId: payout._id,
      targetLabel: `${payout.payoutId} · ${payout.earnerName}`,
      before: { status: from },
      after: { status: to, amount: payout.payoutAmount, ...(payout.utrNumber ? { utrNumber: payout.utrNumber } : {}) },
      reason,
    });
    return ok(payout);
  } catch (err) {
    return errorResponse(err);
  }
}
