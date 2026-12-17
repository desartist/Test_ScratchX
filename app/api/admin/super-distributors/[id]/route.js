// Super_Admin: one Super Distributor's detail, and profile/status changes.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { getSuperDistributorDetail, updateSuperDistributor } from '@/lib/services/network/superDistributorService';

export async function GET(_request, { params }) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    return ok(await getSuperDistributorDetail(id));
  } catch (err) {
    return errorResponse(err);
  }
}

const PICK = ['name', 'phone', 'status', 'companyName', 'appointmentStart', 'appointmentEnd', 'overrideCommissionRate', 'canRegisterRetailers', 'agreementDocUrl', 'canViewContacts', 'canViewOutstandingPayments'];

// "Authorized" access (P1 step 14) is named in the audit log when it changes.
function authorizationChange(before, after) {
  const parts = [];
  for (const [key, what] of [['canViewContacts', 'contacts'], ['canViewOutstandingPayments', 'outstanding payments']]) {
    const was = !!before.profile?.[key];
    const now = !!after.profile?.[key];
    if (was !== now) parts.push(`${now ? 'Authorized' : 'Removed authorization for'} ${what}`);
  }
  return parts.length ? parts.join('; ') : null;
}

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const reason = requireReason(body);
    const input = Object.fromEntries(PICK.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
    const { before, after } = await updateSuperDistributor(id, input);
    await logAdminAction({
      account,
      module: 'Network',
      action: input.status && input.status !== before.status
        ? `Changed Super Distributor status: ${before.status} → ${input.status}`
        : authorizationChange(before, after) || 'Updated Super Distributor',
      request,
      targetType: 'Account',
      targetId: after._id,
      targetLabel: after.profile?.companyName || after.name,
      before: { name: before.name, phone: before.phone, status: before.status, profile: before.profile },
      after: { name: after.name, phone: after.phone, status: after.status, profile: after.profile },
      reason,
    });
    return ok(after);
  } catch (err) {
    return errorResponse(err);
  }
}
