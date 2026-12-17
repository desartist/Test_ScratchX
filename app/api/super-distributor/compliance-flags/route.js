// GET ?status=open|resolved|all&type= — compliance flags on the Super Distributor and their
// distributors, and this month's Compliance score. Super_Admin may view with ?superDistributorId=.
// POST { accountId, type, severity?, title, details? } — flag one of their distributors.
import { ok, errorResponse, readJson, requireNetworkViewer } from '@/lib/network/http';
import { listFlags, networkFlagFilter, raiseManualFlag, complianceMeasures } from '@/lib/services/network/complianceService';
import { networkSettings, monthKeyOf } from '@/lib/services/network/metrics';
import { auditNetworkWrite } from '@/lib/services/network/networkAudit';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const p = new URL(request.url).searchParams;
    const [list, settings] = await Promise.all([listFlags(networkFlagFilter(scope), { status: p.get('status') || 'open', type: p.get('type') || undefined, page: p.get('page') }), networkSettings()]);
    return ok({ ...list, score: { month: monthKeyOf(new Date()), ...(await complianceMeasures(scope, monthKeyOf(new Date()), settings)) } });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const flag = await raiseManualFlag(account, scope, (await readJson(request)) || {});
    await auditNetworkWrite({ account, module: 'Network', action: 'Raised a compliance flag', request, targetType: 'Account', targetId: flag.accountId, targetLabel: flag.title, after: { type: flag.type, severity: flag.severity } });
    return ok(flag, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
