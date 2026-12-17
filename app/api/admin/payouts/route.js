// Super_Admin: payouts. GET ?status=&earnerId=&page= · POST { earnerId, upToPeriod?, notes?, reason }
// builds a draft from the earner's approved, unpaid commission. Records only; no money moves here.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { listPayouts, createPayout } from '@/lib/services/network/payoutService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const p = new URL(request.url).searchParams;
    return ok(await listPayouts({ status: p.get('status') || 'all', earnerId: p.get('earnerId') || undefined, page: p.get('page'), limit: p.get('limit') }));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const payout = await createPayout(account, body.earnerId, { upToPeriod: body.upToPeriod, notes: body.notes });
    await logAdminAction({
      account,
      module: 'Payments',
      action: `Built payout ${payout.payoutId}`,
      request,
      targetType: 'DistributorPayout',
      targetId: payout._id,
      targetLabel: `${payout.payoutId} · ${payout.earnerName}`,
      after: { amount: payout.payoutAmount, lines: payout.commissionCount },
      reason,
    });
    return ok(payout, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
