// Super_Admin: map Distributors to a Super Distributor (POST), or take one off (DELETE).
// Their retailers and Sales Executives move with them (hierarchyService).
import Account from '@/models/accountModel';
import { ok, fail, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { loadSuperDistributor } from '@/lib/services/network/superDistributorService';
import { invalidateNetworkMetrics } from '@/lib/services/network/metrics';
import {
  assignDistributorsToSuperDistributor,
  setDistributorSuperDistributor,
} from '@/lib/services/network/hierarchyService';

const label = (a) => a?.profile?.companyName || a?.name || a?.email;

export async function POST(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const sd = await loadSuperDistributor(id);
    const results = await assignDistributorsToSuperDistributor(sd._id, body.distributorIds);
    invalidateNetworkMetrics(); // they may have come from another network
    const names = await Account.find({ _id: { $in: body.distributorIds } }).select('name email profile.companyName').lean();
    for (const result of results) {
      const distributor = names.find((d) => String(d._id) === String(result.distributorId));
      await logAdminAction({
        account,
        module: 'Network',
        action: `Mapped distributor to Super Distributor ${label(sd)}`,
        request,
        targetType: 'Account',
        targetId: result.distributorId,
        targetLabel: label(distributor),
        before: result.before,
        after: result.after,
        reason,
      });
    }
    return ok(results);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const sd = await loadSuperDistributor(id);
    const distributor = await Account.findOne({ _id: body.distributorId, role: 'Distributor', parentId: sd._id })
      .select('name email profile.companyName')
      .lean()
      .catch(() => null);
    if (!distributor) return fail('This distributor is not under this Super Distributor.', 404);
    const result = await setDistributorSuperDistributor(distributor._id, null);
    invalidateNetworkMetrics(sd._id);
    await logAdminAction({
      account,
      module: 'Network',
      action: `Removed distributor from Super Distributor ${label(sd)}`,
      request,
      targetType: 'Account',
      targetId: distributor._id,
      targetLabel: label(distributor),
      before: result.before,
      after: result.after,
      reason,
    });
    return ok(result);
  } catch (err) {
    return errorResponse(err);
  }
}
