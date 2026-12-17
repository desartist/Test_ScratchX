// Super_Admin: list and create Super Distributors (docs/super-distributor.md).
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { createSuperDistributor, listSuperDistributors } from '@/lib/services/network/superDistributorService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const params = new URL(request.url).searchParams;
    return ok(await listSuperDistributors({ search: params.get('q') || '', status: params.get('status') || '' }));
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
    const sd = await createSuperDistributor(body, { actorId: account._id });
    await logAdminAction({
      account,
      module: 'Network',
      action: 'Created Super Distributor',
      request,
      targetType: 'Account',
      targetId: sd._id,
      targetLabel: sd.profile?.companyName || sd.name,
      after: { email: sd.email, profile: sd.profile },
      reason,
    });
    return ok(sd, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
