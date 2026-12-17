/**
 * Brings existing accounts in line with the network hierarchy. Safe to run any number
 * of times: every step derives the right value from the data and only changes what differs.
 *
 *  1. A Distributor's parentId means its Super Distributor. Distributors created before
 *     this point have the Super_Admin who created them there; that becomes null
 *     (createdBy still records the admin).
 *  2. Distributor.superDistributorId = parentId when the parent is a Super Distributor, else null.
 *  3. Merchant / Sales_Executive.superDistributorId = their Distributor's superDistributorId.
 *  4. Merchants get assignedSalesExecutiveId: null where the field is missing, and lose an
 *     owner that is no longer a Sales Executive under the same Distributor.
 *  5. Super Distributor profile.regionId matches the region that names them.
 *
 * Used by scripts/migrations/backfillNetworkHierarchy.js; returns counts for the log.
 * Relative imports (not @/...) because the migration runs under plain node.
 */
import Account from '../../../models/accountModel.js';
import Region from '../../../models/regionModel.js';

export async function backfillNetworkHierarchy() {
  const counts = {};

  // 1 + 2. Distributors.
  const sdIds = (await Account.find({ role: 'Super_Distributor' }).select('_id').lean()).map((a) => a._id);
  const wrongParent = await Account.updateMany(
    { role: 'Distributor', parentId: { $ne: null, $nin: sdIds } },
    { $set: { parentId: null } }
  );
  counts.distributorParentsCleared = wrongParent.modifiedCount;

  const underSd = await Account.find({ role: 'Distributor', parentId: { $in: sdIds } }).select('_id parentId superDistributorId').lean();
  let fixed = 0;
  for (const d of underSd) {
    if (String(d.superDistributorId || '') !== String(d.parentId)) {
      await Account.updateOne({ _id: d._id }, { $set: { superDistributorId: d.parentId } });
      fixed += 1;
    }
  }
  const unassigned = await Account.updateMany(
    { role: 'Distributor', parentId: null, superDistributorId: { $ne: null } },
    { $set: { superDistributorId: null } }
  );
  counts.distributorsSynced = fixed + unassigned.modifiedCount;

  // 3. Retailers and Sales Executives follow their Distributor.
  const distributors = await Account.find({ role: 'Distributor' }).select('_id superDistributorId').lean();
  let children = 0;
  for (const d of distributors) {
    const res = await Account.updateMany(
      {
        role: { $in: ['Merchant', 'Sales_Executive'] },
        parentId: d._id,
        superDistributorId: { $ne: d.superDistributorId || null },
      },
      { $set: { superDistributorId: d.superDistributorId || null } }
    );
    children += res.modifiedCount;
  }
  const orphans = await Account.updateMany(
    {
      role: { $in: ['Merchant', 'Sales_Executive'] },
      parentId: { $nin: distributors.map((d) => d._id) },
      superDistributorId: { $ne: null },
    },
    { $set: { superDistributorId: null } }
  );
  counts.childrenSynced = children + orphans.modifiedCount;

  // Fields that never existed on old documents.
  const missingSd = await Account.updateMany({ superDistributorId: { $exists: false } }, { $set: { superDistributorId: null } });
  const missingSe = await Account.updateMany(
    { assignedSalesExecutiveId: { $exists: false } },
    { $set: { assignedSalesExecutiveId: null } }
  );
  counts.fieldsDefaulted = missingSd.modifiedCount + missingSe.modifiedCount;

  // 4. A retailer's Sales Executive must still be under the same Distributor.
  const owned = await Account.find({ role: 'Merchant', assignedSalesExecutiveId: { $ne: null } })
    .select('_id parentId assignedSalesExecutiveId')
    .lean();
  let ownersCleared = 0;
  for (const m of owned) {
    const ok = await Account.exists({ _id: m.assignedSalesExecutiveId, role: 'Sales_Executive', parentId: m.parentId });
    if (!ok) {
      await Account.updateOne({ _id: m._id }, { $set: { assignedSalesExecutiveId: null } });
      ownersCleared += 1;
    }
  }
  counts.salesExecutiveOwnersCleared = ownersCleared;

  // 5. Super Distributor -> region pointer.
  const regions = await Region.find({ superDistributorId: { $ne: null } }).select('_id superDistributorId').lean();
  let regionLinks = 0;
  for (const sdId of sdIds) {
    const region = regions.find((r) => String(r.superDistributorId) === String(sdId));
    const res = await Account.updateOne(
      { _id: sdId, 'profile.regionId': { $ne: region ? region._id : null } },
      { $set: { 'profile.regionId': region ? region._id : null } }
    );
    regionLinks += res.modifiedCount;
  }
  counts.regionLinksSynced = regionLinks;

  return counts;
}
