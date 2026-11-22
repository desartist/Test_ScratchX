import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import { hasAdminModulePermission } from '@/lib/adminPermissions';
import { luckyDrawDisabledResponse } from './guard';
import { fail } from './response';
import { ENTRY_ROLES } from './constants';

export { ok, fail, errorResponse, readJson } from './response';

const REDEEM_ROLES = ['Merchant', 'Manager', 'Store_Manager', 'Store_Staff'];

async function authorize(allowedRoles, forbiddenMessage) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return { error: disabled };

  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return { error };
  if (!allowedRoles.includes(account.role)) return { error: fail(forbiddenMessage, 403) };
  return { account, merchantId: String(account._id) };
}

/** Store owner (Merchant) only. Returns { error } or { account, merchantId }. */
export const requireMerchant = () => authorize(['Merchant'], 'Only the store owner can do this');

/** Anyone who staffs a store and may redeem a prize. */
export const requireRedeemer = () => authorize(REDEEM_ROLES, 'Your role cannot redeem Lucky Draw prizes');

/**
 * Lucky Draw oversight for the ScratchX team: Super_Admin always; Admin team members by their
 * sub-role (lib/adminPermissions.js, module "LuckyDraws": view / edit / redraw).
 */
export async function requireLuckyDrawAdmin(action = 'view') {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return { error: disabled };
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return { error };
  if (!hasAdminModulePermission(account, 'LuckyDraws', action)) return { error: fail('You do not have access to this', 403) };
  return { account };
}

/** Anyone who works at the merchant's stores and may type in a Lucky Draw entry. */
export const requireEntryStaff = () => authorize(ENTRY_ROLES, 'Your role cannot add Lucky Draw entries');
