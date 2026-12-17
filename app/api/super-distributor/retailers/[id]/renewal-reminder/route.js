// POST: the Super Distributor sends one of their retailers a plan renewal reminder now
// (in-app and email). At most one every 7 days per retailer; only when the plan ends within
// 30 days or has ended. Audited. Super_Admin's read-only view can't send.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { sendManualRenewalReminder } from '@/lib/services/network/renewalService';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

export async function POST(request, { params }) {
  try {
    const { account, scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const { id } = await params;
    const result = await sendManualRenewalReminder(account, scope, id);
    await auditNetworkWrite({
      account,
      module: 'Network',
      action: 'Sent a renewal reminder',
      request,
      targetType: 'Account',
      targetId: result.merchantId,
      targetLabel: result.businessName,
      after: { daysLeft: result.daysLeft },
    });
    return ok(result);
  } catch (err) {
    return errorResponse(err);
  }
}
