// Which stores a Lucky Draw can use. No server-only imports: the create wizard runs the same checks as the API.

/** True when the store has a map location, which the optional GPS check on QR entries needs. */
export function storeHasLocation(store) {
  const { latitude, longitude } = store || {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  return !(latitude === 0 && longitude === 0);
}

/** Why these active stores cannot run this kind of draw, or null when they can. */
export function storeProblem(drawType, stores, { requireLocation = false } = {}) {
  if (!Array.isArray(stores) || stores.length === 0) return 'You have no active stores. Add a store first.';
  // QR entries prove the customer is at the store with the store QR (staff code or live QR); a map
  // location is only needed when the owner also switched on the GPS check.
  if (requireLocation && drawType !== 'physical' && !stores.some(storeHasLocation)) {
    return 'The GPS check needs a store with a map location. Add a location to one of these stores, or turn the GPS check off.';
  }
  return null;
}
