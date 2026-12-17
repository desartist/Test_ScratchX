// Super_Admin: every compliance flag. GET ?status=&type=&superDistributorId=
// POST { accountId, type, severity?, title, details?, reason } — flag any Distributor or Super Distributor.
import mongoose from 'mongoose';
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { listFlags, raiseManualFlag } from '@/lib/services/network/complianceService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const p = new URL(request.url).searchParams;
    const sd = p.get('superDistributorId');
    const filter = sd && mongoose.isValidObjectId(sd) ? { superDistributorId: new mongoose.Types.ObjectId(sd) } : {};
    return ok(await listFlags(filter, { status: p.get('status') || 'open', type: p.get('type') || undefined, page: p.get('page') }));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = (await readJson(request)) || {};
    const reason = requireReason(body);
    const flag = await raiseManualFlag(account, null, body);
    await logAdminAction({ account, module: 'Network', action: 'Raised a compliance flag', request, targetType: 'Account', targetId: flag.accountId, targetLabel: flag.title, after: { type: flag.type, severity: flag.severity }, reason });
    return ok(flag, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
