// GET: the signed-in Distributor's or Super Distributor's payouts (account shown as last 4 digits),
// and whether their payout details are verified.
import { ok, errorResponse, requireRoles } from '@/lib/network/http';
import Account from '@/models/accountModel';
import { earnerPayouts } from '@/lib/services/network/payoutService';

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Distributor', 'Super_Distributor'], 'Only distributors and Super Distributors have payouts');
    if (error) return error;
    const me = await Account.findById(account._id).select('paymentDetails.verified paymentDetails.accountNumber paymentDetails.upiId').lean();
    const d = me?.paymentDetails || {};
    return ok({ payouts: await earnerPayouts(account._id), details: { onFile: !!(d.accountNumber || d.upiId), verified: !!d.verified } });
  } catch (err) {
    return errorResponse(err);
  }
}
