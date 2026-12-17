// Super_Admin: list and create regions.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { createRegion, listRegions } from '@/lib/services/network/territoryService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const status = new URL(request.url).searchParams.get('status') || undefined;
    return ok(await listRegions({ status }));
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
    const region = await createRegion(body, { actorId: account._id });
    await logAdminAction({
      account,
      module: 'Regions',
      action: 'Created region',
      request,
      targetType: 'Region',
      targetId: region._id,
      targetLabel: `${region.name} (${region.code})`,
      after: { states: region.states, districts: region.districts, superDistributorId: region.superDistributorId },
      reason,
    });
    return ok(region, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
