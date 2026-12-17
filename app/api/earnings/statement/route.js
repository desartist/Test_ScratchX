// GET ?month=YYYY-MM&format=json|csv — the signed-in Distributor's or Super Distributor's
// commission statement for one IST month (lib/services/network/earningsService.js).
// json feeds the printable statement page; csv downloads.
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import { toCsv, csvResponse } from '@/lib/csv';
import Account from '@/models/accountModel';
import { statement, STATEMENT_COLUMNS } from '@/lib/services/network/earningsService';
import { istMonthFromKey } from '@/lib/services/network/metrics';
import { periodOf } from '@/lib/services/network/commissionLedger';

export async function GET(request) {
  try {
    const { account, error } = await requireRoles(['Distributor', 'Super_Distributor'], 'Only distributors and Super Distributors have statements');
    if (error) return error;
    const p = new URL(request.url).searchParams;
    const month = p.get('month') || periodOf(new Date());
    istMonthFromKey(month);
    const me = await Account.findById(account._id).select('name email role profile.companyName').lean();
    const data = await statement(me, month);
    if (p.get('format') === 'csv') return csvResponse(toCsv(data.lines, STATEMENT_COLUMNS), `scratchx-commission-${month}.csv`);
    return ok(data);
  } catch (err) {
    return errorResponse(err);
  }
}
