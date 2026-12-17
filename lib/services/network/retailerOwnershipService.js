/**
 * Which Sales Executive owns a retailer (Account.assignedSalesExecutiveId).
 *
 *  - A Distributor may set it on its own retailers, to one of its own active Sales
 *    Executives, or clear it (null).
 *  - Super_Admin may set it on any retailer, to a Sales Executive under that retailer's
 *    Distributor.
 *  - Moving a retailer or a Sales Executive to another Distributor clears it
 *    (hierarchyService), so an owner is always under the retailer's own Distributor.
 *  - A Sales Executive's network scope is exactly the retailers they own (scope.js).
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import { ValidationError, NotFoundError, AuthorizationError } from '@/lib/errors';

const label = (a) => a?.profile?.storeName || a?.name || a?.email;

export async function assignRetailerSalesExecutive(actor, merchantId, salesExecutiveId) {
  if (!['Distributor', 'Super_Admin'].includes(actor.role)) throw new AuthorizationError('Only the retailer’s distributor can do this');
  if (!mongoose.isValidObjectId(merchantId)) throw new NotFoundError('Retailer not found');
  const query = { _id: merchantId, role: 'Merchant' };
  if (actor.role === 'Distributor') query.parentId = actor._id; // their own retailers only
  const merchant = await Account.findOne(query).select('name email parentId assignedSalesExecutiveId profile.storeName').lean();
  if (!merchant) throw new NotFoundError('Retailer not found');

  let executive = null;
  if (salesExecutiveId !== null && salesExecutiveId !== undefined && salesExecutiveId !== '') {
    if (!mongoose.isValidObjectId(salesExecutiveId)) throw new ValidationError('Choose a Sales Executive.');
    executive = await Account.findOne({ _id: salesExecutiveId, role: 'Sales_Executive', parentId: merchant.parentId })
      .select('name email status')
      .lean();
    if (!executive) throw new ValidationError('That Sales Executive isn’t under this retailer’s distributor.');
    if (executive.status !== 'active') throw new ValidationError(`${executive.name || executive.email} isn’t active.`);
  }

  const before = { assignedSalesExecutiveId: merchant.assignedSalesExecutiveId || null };
  const after = { assignedSalesExecutiveId: executive ? executive._id : null };
  await Account.updateOne({ _id: merchant._id }, { $set: after });
  return { merchant, executive, before, after, label: label(merchant) };
}
