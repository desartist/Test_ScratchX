// Super_Admin: one region (with its territories), and changes to it: name, area,
// exclusivity, status, and which Super Distributor holds it.
import Account from '@/models/accountModel';
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import {
  loadRegion,
  listTerritories,
  updateRegion,
  setRegionStatus,
  assignRegionToSuperDistributor,
} from '@/lib/services/network/territoryService';

export async function GET(_request, { params }) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const region = (await loadRegion(id)).toObject();
    const [territories, superDistributor, distributorOptions] = await Promise.all([
      listTerritories({ regionId: region._id }),
      region.superDistributorId
        ? Account.findById(region.superDistributorId).select('name email status profile.companyName').lean()
        : null,
      // A territory can only go to a Distributor in the region's network (or, for a
      // region with no Super Distributor yet, one that has none).
      Account.find({ role: 'Distributor', superDistributorId: region.superDistributorId || null, isDeleted: { $ne: true } })
        .select('name email status profile.companyName')
        .sort({ name: 1 })
        .limit(500)
        .lean(),
    ]);
    return ok({ region, superDistributor, territories, distributorOptions });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const region = await loadRegion(id);
    const audit = (action, before, after) =>
      logAdminAction({
        account,
        module: 'Regions',
        action,
        request,
        targetType: 'Region',
        targetId: region._id,
        targetLabel: `${region.name} (${region.code})`,
        before,
        after,
        reason,
      });

    // Status first: deactivating releases the area and the Super Distributor.
    if (body.status !== undefined) {
      const change = await setRegionStatus(id, body.status);
      await audit(`Changed region status: ${change.before.status} → ${change.after.status}`, change.before, change.after);
    }
    const fields = ['name', 'states', 'districts', 'exclusive'].filter((k) => body[k] !== undefined);
    if (fields.length) {
      const patch = Object.fromEntries(fields.map((k) => [k, body[k]]));
      const change = await updateRegion(id, patch);
      const pick = (r) => Object.fromEntries(fields.map((k) => [k, r[k]]));
      await audit('Updated region', pick(change.before), pick(change.after));
    }
    if (body.superDistributorId !== undefined) {
      const change = await assignRegionToSuperDistributor(id, body.superDistributorId || null);
      await audit(body.superDistributorId ? 'Assigned region to Super Distributor' : 'Removed Super Distributor from region', change.before, change.after);
    }
    const updated = (await loadRegion(id)).toObject();
    return ok(updated);
  } catch (err) {
    return errorResponse(err);
  }
}
