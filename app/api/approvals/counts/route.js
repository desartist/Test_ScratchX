// What is waiting for the signed-in account (menu badges).
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { pendingCounts } from '@/lib/services/approvals/approvalService';

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Super_Admin', 'Super_Distributor', 'Distributor']);
    if (error) return error;
    return ok(await pendingCounts(account));
  } catch (err) {
    return errorResponse(err);
  }
}
