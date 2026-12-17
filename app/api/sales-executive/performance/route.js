// "My Performance": a Sales Executive's leads, conversions, follow-ups and retailers.
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { getNetworkScope } from '@/lib/services/network/scope';
import { salesExecutivePerformance } from '@/lib/services/network/salesExecutivePerformance';

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Sales_Executive'], 'Only Sales Executives have this page');
    if (error) return error;
    return ok(await salesExecutivePerformance(await getNetworkScope(account), { accountId: account._id }));
  } catch (err) {
    return errorResponse(err);
  }
}
