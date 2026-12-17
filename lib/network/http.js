// Route helpers for the Super Distributor network APIs. Same response shape as
// the Lucky Draw routes: { success, data, error, code? }.
import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import { ValidationError } from '@/lib/errors';
import { fail } from '@/lib/luckyDraw/response';

export { ok, fail, readJson } from '@/lib/luckyDraw/response';

/** Maps service errors to HTTP. Anything unexpected becomes a generic 500. */
export function errorResponse(error) {
  const status = error?.statusCode || (error?.name === 'ValidationError' ? 400 : 500);
  if (status >= 500) console.error('[Network]', error);
  // Per-row problems (e.g. which distributor's target is over its limit) for the form.
  if (status < 500 && Array.isArray(error?.details)) {
    return Response.json({ success: false, data: null, error: error.message, code: error.code || null, details: error.details }, { status });
  }
  return fail(status >= 500 ? 'Something went wrong. Please try again.' : error.message, status, error?.code || null);
}

/** Signed in and one of `roles`. Returns { error } or { account }. */
export async function requireRoles(roles, forbiddenMessage = 'You do not have access to this') {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return { error };
  if (!roles.includes(account.role)) return { error: fail(forbiddenMessage, 403) };
  return { account };
}

export const requireSuperAdmin = () => requireRoles(['Super_Admin'], 'Only ScratchX admins can do this');

/**
 * Every Super_Admin change to the network is audited with a reason
 * (spec section 5). Returns the trimmed reason or throws.
 */
export function requireReason(body) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason) throw new ValidationError('Add a reason. It is saved in the audit log.');
  if (reason.length > 500) throw new ValidationError('Keep the reason under 500 characters.');
  return reason;
}

/**
 * Super Distributor read routes. A Super Distributor sees their own network; Super_Admin
 * must name one with ?superDistributorId= and sees it read-only. Returns { error } or
 * { account, scope } (lib/services/network/scope.js).
 */
export async function requireNetworkViewer(request) {
  const { account, error } = await requireRoles(['Super_Distributor', 'Super_Admin'], 'Only Super Distributors can see this');
  if (error) return { error };
  const asSuperDistributorId = new URL(request.url).searchParams.get('superDistributorId');
  if (account.role === 'Super_Admin' && !asSuperDistributorId) {
    return { error: fail('Choose a Super Distributor to view (superDistributorId).', 400) };
  }
  const { getNetworkScope } = await import('@/lib/services/network/scope');
  // A Super Distributor's own ?superDistributorId= is ignored: they only ever see their own network.
  const scope = await getNetworkScope(account, account.role === 'Super_Admin' ? { asSuperDistributorId } : {});
  return { account, scope };
}

/**
 * A Super Distributor supervises; it never runs campaigns or buys plans and scratch packs
 * (docs/super-distributor.md, Rules). Routes that only check "signed in" call this so the
 * new role can't use them. Returns a 403 Response, or null to carry on.
 */
export function refuseSupervisor(account) {
  if (account?.role !== 'Super_Distributor') return null;
  return Response.json(
    { success: false, error: 'Super Distributors supervise their network and can’t do this themselves. Raise a request instead.' },
    { status: 403 }
  );
}
