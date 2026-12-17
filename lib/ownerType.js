/**
 * Which Notification.ownerType an account's notifications are stored under.
 *
 * Exact role matches only: a substring test such as role.includes("distributor")
 * would file a Super_Distributor's notifications under "distributor".
 */
export function notificationOwnerType(role) {
  if (role === "Super_Distributor") return "super_distributor";
  if (role === "Sales_Executive") return "sales_executive";
  if (role === "Distributor") return "distributor";
  return "merchant";
}

/**
 * Subscription / scratch-pack owner type ('distributor' or 'merchant'). Exact match for the
 * same reason as above: a Super_Distributor must never be billed as a Distributor.
 */
export function billingOwnerType(role) {
  return role === "Distributor" ? "distributor" : "merchant";
}

/**
 * Which notifications an account may read or change: its own, plus (for a Manager) the
 * Merchant's it works under, matching what /api/notifications/recent shows them.
 */
export function notificationOwnerFilter(account) {
  const ids = [account._id];
  if (account.role === "Manager" && account.parentId) ids.push(account.parentId);
  return { ownerId: { $in: ids }, ownerType: notificationOwnerType(account.role) };
}
