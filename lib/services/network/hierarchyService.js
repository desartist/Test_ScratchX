/**
 * The network hierarchy: Super Distributor -> Distributor -> Sales Executive / Merchant.
 *
 * This is the only code that writes Account.superDistributorId or moves accounts between
 * parents. The copy of superDistributorId on Distributors, Sales Executives and Merchants
 * is what lets network queries run without chained lookups, so every move here updates
 * the whole subtree in the same call. Every function accepts an optional Mongo `session`
 * (approval execution runs inside a transaction).
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import { NotFoundError, ConflictError, ValidationError } from '@/lib/errors';
import { releaseDistributorTerritories } from './territoryService';

const opt = (session) => (session ? { session } : {});

async function loadAccount(id, role, label, session) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError(`${label} not found`);
  const account = await Account.findOne({ _id: id, role }).session(session || null);
  if (!account) throw new NotFoundError(`${label} not found`);
  return account;
}

const label = (account) => account?.profile?.companyName || account?.name || account?.email || 'this account';

/**
 * Network fields for an account being created under `parentId` (a Distributor):
 * spread into Account.create(...) so new retailers and Sales Executives join the
 * Distributor's Super Distributor network from the start. Reads the parent fresh,
 * so a recent move isn't missed.
 */
export async function childNetworkFields(parentId, { session } = {}) {
  if (!parentId) return { superDistributorId: null };
  const parent = await Account.findById(parentId).select('role superDistributorId').session(session || null).lean();
  if (!parent || parent.role !== 'Distributor') return { superDistributorId: null };
  return { superDistributorId: parent.superDistributorId || null };
}

/**
 * Puts a Distributor under a Super Distributor (sdId), or leaves it unassigned (sdId = null).
 * Its Sales Executives and retailers follow. Territories in a region that doesn't belong to
 * the new Super Distributor are unassigned.
 */
export async function setDistributorSuperDistributor(distributorId, sdId, { session } = {}) {
  const distributor = await loadAccount(distributorId, 'Distributor', 'Distributor', session);
  let sd = null;
  if (sdId) {
    sd = await loadAccount(sdId, 'Super_Distributor', 'Super Distributor', session);
    if (sd.status !== 'active') throw new ConflictError(`${label(sd)} is not active.`);
  }
  const before = { parentId: distributor.parentId || null, superDistributorId: distributor.superDistributorId || null };
  const target = sd ? sd._id : null;

  await Account.updateOne(
    { _id: distributor._id },
    { $set: { parentId: target, superDistributorId: target } },
    opt(session)
  );
  const children = await Account.updateMany(
    { parentId: distributor._id, role: { $in: ['Merchant', 'Sales_Executive'] } },
    { $set: { superDistributorId: target } },
    opt(session)
  );
  const territoriesReleased = await releaseDistributorTerritories(distributor._id, {
    keepSuperDistributorId: target,
    session,
  });

  return {
    before,
    after: { parentId: target, superDistributorId: target },
    childrenUpdated: children.modifiedCount ?? 0,
    territoriesReleased,
  };
}

/** Super_Admin mapping several Distributors to one Super Distributor at once. */
export async function assignDistributorsToSuperDistributor(sdId, distributorIds, { session } = {}) {
  if (!Array.isArray(distributorIds) || !distributorIds.length) throw new ValidationError('Pick at least one distributor.');
  const results = [];
  for (const id of distributorIds) results.push({ distributorId: id, ...(await setDistributorSuperDistributor(id, sdId, { session })) });
  return results;
}

/** Moves a retailer to another Distributor. Its Sales Executive owner is cleared. */
export async function transferRetailer(merchantId, toDistributorId, { session } = {}) {
  const merchant = await loadAccount(merchantId, 'Merchant', 'Retailer', session);
  const to = await loadAccount(toDistributorId, 'Distributor', 'Distributor', session);
  if (to.status !== 'active') throw new ConflictError(`${label(to)} is not active.`);
  if (String(merchant.parentId || '') === String(to._id)) throw new ConflictError('The retailer is already with this distributor.');
  const before = {
    parentId: merchant.parentId || null,
    superDistributorId: merchant.superDistributorId || null,
    assignedSalesExecutiveId: merchant.assignedSalesExecutiveId || null,
  };
  const after = { parentId: to._id, superDistributorId: to.superDistributorId || null, assignedSalesExecutiveId: null };
  await Account.updateOne({ _id: merchant._id }, { $set: after }, opt(session));
  return { before, after };
}

/**
 * Moves a Sales Executive to another Distributor. The retailers they owned and the leads
 * assigned to them stay with the old Distributor, unassigned.
 */
export async function transferSalesExecutive(salesExecutiveId, toDistributorId, { session } = {}) {
  const executive = await loadAccount(salesExecutiveId, 'Sales_Executive', 'Sales Executive', session);
  const to = await loadAccount(toDistributorId, 'Distributor', 'Distributor', session);
  if (to.status !== 'active') throw new ConflictError(`${label(to)} is not active.`);
  if (String(executive.parentId || '') === String(to._id)) throw new ConflictError('The Sales Executive is already with this distributor.');
  const before = { parentId: executive.parentId || null, superDistributorId: executive.superDistributorId || null };
  const after = { parentId: to._id, superDistributorId: to.superDistributorId || null };

  await Account.updateOne({ _id: executive._id }, { $set: after }, opt(session));
  const retailers = await Account.updateMany(
    { role: 'Merchant', assignedSalesExecutiveId: executive._id },
    { $set: { assignedSalesExecutiveId: null } },
    opt(session)
  );
  const leads = before.parentId
    ? await Lead.updateMany(
        { distributorId: before.parentId, assignedTo: executive._id },
        { $set: { assignedTo: null } },
        opt(session)
      )
    : { modifiedCount: 0 };
  return {
    before,
    after,
    retailersUnassigned: retailers.modifiedCount ?? 0,
    leadsUnassigned: leads.modifiedCount ?? 0,
  };
}

/** The Distributors under a Super Distributor, with how many retailers and Sales Executives each has. */
export async function listSuperDistributorDistributors(sdId) {
  const distributors = await Account.find({ role: 'Distributor', parentId: sdId })
    .select('name email phone status profile.companyName profile.territory createdAt')
    .sort({ name: 1 })
    .lean();
  const counts = await Account.aggregate([
    { $match: { parentId: { $in: distributors.map((d) => d._id) }, role: { $in: ['Merchant', 'Sales_Executive'] } } },
    { $group: { _id: { parentId: '$parentId', role: '$role' }, n: { $sum: 1 } } },
  ]);
  const count = (id, role) => counts.find((c) => String(c._id.parentId) === String(id) && c._id.role === role)?.n || 0;
  return distributors.map((d) => ({
    ...d,
    retailerCount: count(d._id, 'Merchant'),
    salesExecutiveCount: count(d._id, 'Sales_Executive'),
  }));
}
