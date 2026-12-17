// PATCH { distributorId }: a Super Distributor moves a lead to another of their distributors.
import { ok, fail, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';
import { checkTerritory } from '@/lib/services/network/territoryTools';
import { moveNetworkLead } from '@/lib/services/network/networkLeadService';

export async function PATCH(request, { params }) {
  try {
    const { account, error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    if (scope.readOnly) return fail('This view is read-only.', 403);
    const { id } = await params;
    const body = await readJson(request);
    const { lead, before, after } = await moveNetworkLead(account, scope, id, body.distributorId);
    await auditNetworkWrite({
      account,
      module: 'Leads',
      action: 'Moved a lead to another distributor',
      request,
      targetType: 'Lead',
      targetId: lead._id,
      targetLabel: lead.businessName,
      before,
      after,
    });
    // Moved either way; if its pincode sits in another distributor's territory, say so.
    const territoryWarningInfo = await checkTerritory({ pincode: lead.pincode, distributorId: lead.distributorId, subject: { type: 'Lead', id: lead._id, label: lead.businessName } });
    return ok({ _id: lead._id, distributorId: lead.distributorId, status: lead.status, territoryWarning: territoryWarningInfo });
  } catch (err) {
    return errorResponse(err);
  }
}
