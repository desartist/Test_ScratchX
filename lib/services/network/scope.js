/**
 * Who may see what in the distributor network. Every network API calls
 * getNetworkScope() and uses its filters; nothing trusts ids from the browser.
 *
 * The account is re-read from the database on every call (never the session's
 * cached copy), so a suspension or a move between Super Distributors applies at once.
 *
 *  - Super_Admin: everything (isGlobal). May look at one Super Distributor's network
 *    read-only by passing { asSuperDistributorId }.
 *  - Super_Distributor: Distributors whose parentId is them, and everything under those.
 *    Both the parent link and the copied superDistributorId must match, so a stale copy
 *    can never widen the view. Unassigned Distributors are visible to Super_Admin only.
 *  - Distributor: its own Sales Executives, retailers, leads and territories (today's rule).
 *  - Sales_Executive: retailers assigned to them and leads assigned to them, under their
 *    own Distributor.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import Territory from '@/models/territoryModel';
import Lead from '@/models/leadModel';
import { AuthorizationError, NotFoundError, ValidationError } from '@/lib/errors';

const NONE = { _id: { $in: [] } };

async function freshAccount(id, allowInactive) {
  const account = await Account.findById(id).select('role status parentId superDistributorId').lean();
  if (!account || (!allowInactive && account.status !== 'active')) throw new AuthorizationError('Your account is not active');
  return account;
}

async function superDistributorScope(sdId, { viewerRole, readOnly }) {
  const [distributors, sd] = await Promise.all([
    Account.find({ role: 'Distributor', parentId: sdId }).select('_id').lean(),
    Account.findById(sdId).select('profile.canViewContacts profile.canViewOutstandingPayments').lean(),
  ]);
  const distributorIds = distributors.map((d) => d._id);
  const regions = await Region.find({ superDistributorId: sdId }).select('_id').lean();
  const regionIds = regions.map((r) => r._id);
  const inNetwork = { superDistributorId: sdId, parentId: { $in: distributorIds } };
  const filters = {
    distributors: { role: 'Distributor', parentId: sdId },
    salesExecutives: { role: 'Sales_Executive', ...inNetwork },
    merchants: { role: 'Merchant', ...inNetwork },
    leads: { distributorId: { $in: distributorIds } },
    regions: { _id: { $in: regionIds } },
    territories: { regionId: { $in: regionIds } },
  };
  return {
    role: viewerRole,
    viewingAs: 'Super_Distributor',
    superDistributorId: sdId,
    readOnly,
    isGlobal: false,
    superDistributorIds: [sdId],
    distributorIds,
    regionIds,
    filters,
    // "Authorized" (P1 step 14): ScratchX can let a Super Distributor see their network's retailer
    // and lead contacts unmasked, and outstanding payments. Off by default; Super_Admin sees
    // the same as the Super Distributor in the read-only view.
    contactsVisible: !!sd?.profile?.canViewContacts,
    outstandingPaymentsVisible: !!sd?.profile?.canViewOutstandingPayments,
  };
}

/**
 * @param {object} account the signed-in account (only its _id is trusted)
 * @param {object} [options]
 * @param {string} [options.asSuperDistributorId] Super_Admin only: view this Super Distributor's network
 * @param {boolean} [options.allowInactive] internal only: the network of an account that may since
 *   have been suspended (approval execution re-checks a request against its requester's network)
 */
export async function getNetworkScope(account, { asSuperDistributorId, allowInactive = false } = {}) {
  if (!account?._id) throw new AuthorizationError('Sign in again');
  const me = await freshAccount(account._id, allowInactive);

  if (me.role === 'Super_Admin') {
    if (asSuperDistributorId) {
      if (!mongoose.isValidObjectId(asSuperDistributorId)) throw new ValidationError('superDistributorId is not valid');
      const sd = await Account.findOne({ _id: asSuperDistributorId, role: 'Super_Distributor' }).select('_id').lean();
      if (!sd) throw new NotFoundError('Super Distributor not found');
      return superDistributorScope(sd._id, { viewerRole: 'Super_Admin', readOnly: true });
    }
    return {
      role: 'Super_Admin',
      viewingAs: 'Super_Admin',
      readOnly: false,
      isGlobal: true,
      filters: {
        distributors: { role: 'Distributor' },
        salesExecutives: { role: 'Sales_Executive' },
        merchants: { role: 'Merchant' },
        leads: {},
        regions: {},
        territories: {},
      },
    };
  }

  if (me.role === 'Super_Distributor') {
    return superDistributorScope(me._id, { viewerRole: 'Super_Distributor', readOnly: false });
  }

  if (me.role === 'Distributor') {
    return {
      role: 'Distributor',
      viewingAs: 'Distributor',
      readOnly: false,
      isGlobal: false,
      distributorIds: [me._id],
      filters: {
        distributors: { role: 'Distributor', _id: me._id },
        salesExecutives: { role: 'Sales_Executive', parentId: me._id },
        merchants: { role: 'Merchant', parentId: me._id },
        leads: { distributorId: me._id },
        regions: NONE,
        territories: { distributorId: me._id },
      },
    };
  }

  if (me.role === 'Sales_Executive') {
    const parent = me.parentId || null;
    return {
      role: 'Sales_Executive',
      viewingAs: 'Sales_Executive',
      readOnly: false,
      isGlobal: false,
      distributorIds: [],
      filters: {
        distributors: NONE,
        salesExecutives: { role: 'Sales_Executive', _id: me._id },
        merchants: { role: 'Merchant', parentId: parent, assignedSalesExecutiveId: me._id },
        leads: { distributorId: parent, assignedTo: me._id },
        regions: NONE,
        territories: NONE,
      },
    };
  }

  throw new AuthorizationError('Your role has no network access');
}

/**
 * For scheduled jobs only (no signed-in account): one Super Distributor's network, read-only.
 * Never reachable from a request.
 */
export async function systemScopeFor(superDistributorId) {
  const sd = await Account.findOne({ _id: superDistributorId, role: 'Super_Distributor' }).select('_id').lean();
  if (!sd) throw new NotFoundError('Super Distributor not found');
  return superDistributorScope(sd._id, { viewerRole: 'System', readOnly: true });
}

const KINDS = {
  distributor: { model: Account, filter: 'distributors', label: 'Distributor' },
  salesExecutive: { model: Account, filter: 'salesExecutives', label: 'Sales Executive' },
  merchant: { model: Account, filter: 'merchants', label: 'Retailer' },
  lead: { model: Lead, filter: 'leads', label: 'Lead' },
  region: { model: Region, filter: 'regions', label: 'Region' },
  territory: { model: Territory, filter: 'territories', label: 'Territory' },
};

/**
 * Throws a 404 unless `id` is inside the scope. A record outside your network answers
 * exactly like one that doesn't exist, so ids can't be probed.
 */
export async function assertInScope(scope, kind, id) {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`Unknown scope kind: ${kind}`);
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError(`${spec.label} not found`);
  // $and, not a spread: several filters restrict _id themselves (a Distributor's own id,
  // the region list, the empty set), and spreading would overwrite that restriction.
  const found = await spec.model.exists({ $and: [scope.filters[spec.filter], { _id: id }] });
  if (!found) throw new NotFoundError(`${spec.label} not found`);
  return found._id;
}

/** Narrows a scope filter to one Distributor inside it (for ?distributorId= filters). */
export async function narrowToDistributor(scope, distributorId) {
  if (!distributorId) return null;
  return assertInScope(scope, 'distributor', distributorId);
}
