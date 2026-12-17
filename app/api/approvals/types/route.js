// Request types and who may raise each (the New request form).
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { approvalTypeLabels } from '@/lib/services/approvals/approvalService';

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Super_Admin', 'Super_Distributor', 'Distributor']);
    if (error) return error;
    const all = approvalTypeLabels();
    const mine = account.role === 'Super_Admin' ? all : Object.fromEntries(Object.entries(all).filter(([, t]) => t.requesterRoles.includes(account.role)));
    return ok(mine);
  } catch (err) {
    return errorResponse(err);
  }
}
