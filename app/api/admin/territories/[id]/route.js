// Super_Admin: change a territory's name, area, Distributor or status.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { loadTerritory, updateTerritory, setTerritoryStatus } from '@/lib/services/network/territoryService';

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const territory = await loadTerritory(id);
    const audit = (action, before, after) =>
      logAdminAction({
        account,
        module: 'Regions',
        action,
        request,
        targetType: 'Territory',
        targetId: territory._id,
        targetLabel: territory.name,
        before,
        after,
        reason,
      });

    if (body.status !== undefined) {
      const change = await setTerritoryStatus(id, body.status);
      await audit(`Changed territory status: ${change.before.status} → ${change.after.status}`, change.before, change.after);
    }
    const fields = ['name', 'cities', 'pincodes', 'distributorId'].filter((k) => body[k] !== undefined);
    if (fields.length) {
      const change = await updateTerritory(id, Object.fromEntries(fields.map((k) => [k, body[k]])));
      const pick = (t) => Object.fromEntries(fields.map((k) => [k, t[k]]));
      await audit('Updated territory', pick(change.before), pick(change.after));
    }
    return ok((await loadTerritory(id)).toObject());
  } catch (err) {
    return errorResponse(err);
  }
}
