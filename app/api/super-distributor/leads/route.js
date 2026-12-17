// POST: a Super Distributor creates a retailer lead for one of their distributors.
// (The leads list itself is GET /api/super-distributor/network/leads.)
import { ok, fail, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';
import { checkTerritory } from '@/lib/services/network/territoryTools';
import { createNetworkLead } from '@/lib/services/network/networkLeadService';

export async function POST(request) {
  try {
    const { account, error, scope } = await requireNetworkViewer(request);
    if (error) return error;
    if (scope.readOnly) return fail('This view is read-only.', 403);
    const lead = await createNetworkLead(account, scope, await readJson(request));
    await auditNetworkWrite({
      account,
      module: 'Leads',
      action: 'Created a lead for a distributor',
      request,
      targetType: 'Lead',
      targetId: lead._id,
      targetLabel: lead.businessName,
      after: { distributorId: lead.distributorId, status: lead.status },
    });
    // Saved either way; a pincode in another distributor's territory comes back as a warning.
    const territoryWarningInfo = await checkTerritory({ pincode: lead.pincode, distributorId: lead.distributorId, subject: { type: 'Lead', id: lead._id, label: lead.businessName } });
    return ok({ _id: lead._id, businessName: lead.businessName, status: lead.status, distributorId: lead.distributorId, territoryWarning: territoryWarningInfo }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
