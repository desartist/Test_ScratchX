// GET: the signed-in Distributor's shared performance reviews and improvement plans (P1 step 9).
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { myPerformance } from '@/lib/services/network/performanceService';

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Distributor'], 'Only distributors have performance reviews');
    if (error) return error;
    return ok(await myPerformance(account._id));
  } catch (err) {
    return errorResponse(err);
  }
}
