// Super_Admin: list territories (?regionId=&distributorId=) and create one.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { createTerritory, listTerritories } from '@/lib/services/network/territoryService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(
      await listTerritories({
        regionId: params.get('regionId') || undefined,
        distributorId: params.get('distributorId') || undefined,
        status: params.get('status') || undefined,
      })
    );
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const territory = await createTerritory(body, { actorId: account._id });
    await logAdminAction({
      account,
      module: 'Regions',
      action: 'Created territory',
      request,
      targetType: 'Territory',
      targetId: territory._id,
      targetLabel: territory.name,
      after: { regionId: territory.regionId, cities: territory.cities, pincodes: territory.pincodes, distributorId: territory.distributorId },
      reason,
    });
    return ok(territory, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
