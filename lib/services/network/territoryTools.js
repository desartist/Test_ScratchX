/**
 * Territory tools (docs/super-distributor.md, P1 step 10; spec KRA 05).
 *
 *  - territoryMap(scope): the region as a tree — state → covered cities and pincode territories,
 *    each with its distributor and how many retailers / leads sit there.
 *  - coverageReport(scope): every pincode where the network has retailers or leads, whether a
 *    territory covers it (by pincode, or by city), whose it is, and records that sit in ANOTHER
 *    distributor's territory. Gaps (uncovered) first.
 *  - territoryConflict({ pincode, distributorId }): is this pincode in another distributor's
 *    territory? Used when a lead or retailer is created or edited: the save still goes through,
 *    and the caller returns a warning (step 11 also raises a compliance flag).
 * Coverage matching is the same as the territory filter on the Retailers page: a retailer's
 * businessInfo pincode / city, a lead's pincode / city.
 */
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Region from '@/models/regionModel';
import Territory from '@/models/territoryModel';
import AreaClaim from '@/models/areaClaimModel';
import { canonicalState } from '@/lib/network/indianStates';
import { placeKey, findOwnerOfPincode } from './territoryService';
import { raiseAutoFlag } from './complianceService';

const key = (id) => String(id ?? '');
const label = (a) => a?.profile?.companyName || a?.name || a?.email || '—';
const PIN = /^[1-9]\d{5}$/;

// ─── Conflict check ───────────────────────────────────────────────────────────

/**
 * Null when fine; otherwise { pincode, territoryId, territoryName, ownerDistributorId,
 * sameNetwork }. Only a territory that HAS a distributor, other than `distributorId`, is a
 * conflict (a free territory, or no territory at all, is not).
 */
export async function territoryConflict({ pincode, distributorId }) {
  const pin = String(pincode ?? '').trim();
  if (!distributorId || !PIN.test(pin)) return null;
  const owner = await findOwnerOfPincode(pin);
  const ownerDistributorId = owner?.territory?.distributorId;
  if (!ownerDistributorId || key(ownerDistributorId) === key(distributorId)) return null;
  const mine = await Account.findById(distributorId).select('superDistributorId').lean();
  return {
    pincode: pin,
    territoryId: owner.territory._id,
    territoryName: owner.territory.name,
    ownerDistributorId,
    sameNetwork: !!mine?.superDistributorId && key(mine.superDistributorId) === key(owner.region?.superDistributorId),
  };
}

/** What the person saving sees (never another network's distributor by name). */
export function territoryWarning(conflict) {
  if (!conflict) return null;
  return {
    pincode: conflict.pincode,
    territory: conflict.territoryName,
    message: `Saved, but pincode ${conflict.pincode} is in another distributor's territory (${conflict.territoryName}). A compliance flag went to ${conflict.sameNetwork ? 'your Super Distributor' : 'ScratchX'}; check the pincode.`,
  };
}

/**
 * The check every save runs (P1 steps 10–11): if the pincode is in another distributor's
 * territory, raise an out_of_territory compliance flag on the record's distributor (once per
 * record and pincode) and return the warning for the person saving. Never throws.
 * subject: { type: 'Lead' | 'Account', id, label }
 */
export async function checkTerritory({ pincode, distributorId, subject }) {
  try {
    const conflict = await territoryConflict({ pincode, distributorId });
    if (!conflict) return null;
    await raiseAutoFlag({
      accountId: distributorId,
      type: 'out_of_territory',
      title: `${subject.type === 'Lead' ? 'Lead' : 'Retailer'} in another distributor's territory`,
      details: `${subject.label || 'A record'} has pincode ${conflict.pincode}, which is in the territory "${conflict.territoryName}"${conflict.sameNetwork ? ' (same network)' : ' (another network)'}.`,
      relatedType: subject.type,
      relatedId: subject.id,
      sourceKey: `oot:${subject.type}:${subject.id}:${conflict.pincode}`,
    });
    return territoryWarning(conflict);
  } catch (error) {
    console.error('[territoryTools] territory check failed:', error);
    return null;
  }
}

// ─── Shared: who covers what ──────────────────────────────────────────────────

async function scopeData(scope) {
  const regionFilter = scope.filters.regions;
  const [regions, territories, retailers, leads] = await Promise.all([
    Region.find(regionFilter).select('name code states districts status').lean(),
    Territory.find({ ...scope.filters.territories, status: 'active' }).select('name cities pincodes distributorId regionId').lean(),
    Account.find(scope.filters.merchants).select('parentId businessInfo.pincode businessInfo.city businessInfo.state').lean(),
    Lead.find(scope.filters.leads).select('distributorId pincode city state status').lean(),
  ]);
  const distributors = await Account.find({ _id: { $in: territories.map((t) => t.distributorId).filter(Boolean) } })
    .select('name email profile.companyName')
    .lean();
  return { regions, territories, retailers, leads, distributorBy: new Map(distributors.map((d) => [key(d._id), d])) };
}

/** Records as { kind, distributorId, pincode, city, state }. */
function places({ retailers, leads }) {
  return [
    ...retailers.map((r) => ({ kind: 'retailer', distributorId: r.parentId, pincode: r.businessInfo?.pincode || null, city: r.businessInfo?.city || null, state: r.businessInfo?.state || null })),
    ...leads.map((l) => ({ kind: 'lead', distributorId: l.distributorId, pincode: l.pincode || null, city: l.city || null, state: l.state || null })),
  ];
}

/** Map pincode -> territory and "state|city" -> territory, from the claims (so it matches exactly). */
async function claimMaps(records) {
  const pins = [...new Set(records.map((r) => String(r.pincode || '').trim()).filter((p) => PIN.test(p)))];
  const cityKeys = [
    ...new Set(
      records
        .map((r) => {
          const state = canonicalState(r.state);
          return state && r.city ? placeKey({ state, name: r.city }) : null;
        })
        .filter(Boolean)
    ),
  ];
  const claims = await AreaClaim.find({
    $or: [
      { kind: 'territory_pincode', value: { $in: pins } },
      { kind: 'territory_city', value: { $in: cityKeys } },
    ],
  }).lean();
  const territories = await Territory.find({ _id: { $in: claims.map((c) => c.ownerId) } }).select('name distributorId regionId').lean();
  const tBy = new Map(territories.map((t) => [key(t._id), t]));
  const byPin = new Map();
  const byCity = new Map();
  for (const c of claims) (c.kind === 'territory_pincode' ? byPin : byCity).set(c.value, tBy.get(key(c.ownerId)));
  return { byPin, byCity };
}

function coverOf(record, maps) {
  const pin = String(record.pincode || '').trim();
  if (PIN.test(pin) && maps.byPin.get(pin)) return { territory: maps.byPin.get(pin), by: 'pincode' };
  const state = canonicalState(record.state);
  if (state && record.city) {
    const t = maps.byCity.get(placeKey({ state, name: record.city }));
    if (t) return { territory: t, by: 'city' };
  }
  return null;
}

// ─── Coverage ─────────────────────────────────────────────────────────────────

export async function coverageReport(scope) {
  const data = await scopeData(scope);
  const records = places(data);
  const maps = await claimMaps(records);
  const rows = new Map();
  let noPincode = 0;
  let conflicts = 0;
  for (const r of records) {
    const pin = String(r.pincode || '').trim();
    if (!PIN.test(pin)) {
      noPincode += 1;
      continue;
    }
    if (!rows.has(pin)) rows.set(pin, { pincode: pin, city: r.city || null, retailers: 0, leads: 0, coveredBy: null, outsideOwner: 0 });
    const row = rows.get(pin);
    row[r.kind === 'retailer' ? 'retailers' : 'leads'] += 1;
    if (!row.city && r.city) row.city = r.city;
    const cover = coverOf(r, maps);
    if (cover && !row.coveredBy) {
      const t = cover.territory;
      // A territory of another network can cover a pincode this network sells in: don't name its distributor.
      const owner = t.distributorId ? data.distributorBy.get(key(t.distributorId)) : null;
      row.coveredBy = { territoryId: t._id, territory: t.name, by: cover.by, distributor: t.distributorId ? (owner ? label(owner) : 'another network') : null };
    }
    if (cover?.territory?.distributorId && r.distributorId && key(cover.territory.distributorId) !== key(r.distributorId)) {
      row.outsideOwner += 1;
      conflicts += 1;
    }
  }
  const list = [...rows.values()].sort((a, b) => !!a.coveredBy - !!b.coveredBy || b.retailers + b.leads - (a.retailers + a.leads));
  return {
    summary: {
      pincodes: list.length,
      covered: list.filter((r) => r.coveredBy).length,
      gaps: list.filter((r) => !r.coveredBy).length,
      retailersInGaps: list.filter((r) => !r.coveredBy).reduce((t, r) => t + r.retailers, 0),
      leadsInGaps: list.filter((r) => !r.coveredBy).reduce((t, r) => t + r.leads, 0),
      withoutPincode: noPincode,
      inAnotherDistributorsTerritory: conflicts,
    },
    rows: list,
  };
}

export const COVERAGE_COLUMNS = [
  { label: 'Pincode', value: (r) => r.pincode },
  { label: 'City', value: (r) => r.city || '' },
  { label: 'Retailers', value: (r) => r.retailers },
  { label: 'Leads', value: (r) => r.leads },
  { label: 'Covered', value: (r) => (r.coveredBy ? 'yes' : 'no') },
  { label: 'Territory', value: (r) => r.coveredBy?.territory || '' },
  { label: 'Covered by', value: (r) => r.coveredBy?.by || '' },
  { label: 'Distributor', value: (r) => r.coveredBy?.distributor || (r.coveredBy ? 'unassigned' : '') },
  { label: "In another distributor's territory", value: (r) => r.outsideOwner },
];

// ─── Map ──────────────────────────────────────────────────────────────────────

/**
 * { regions: [{ name, code, states: [{ state, wholeState, districts, cities: [{ name, territory, distributor, retailers, leads }] }] }],
 *   pincodeTerritories: [{ territory, distributor, pincodes: [{ pincode, retailers, leads }] }], unassignedTerritories }
 */
export async function territoryMap(scope) {
  const data = await scopeData(scope);
  const records = places(data);
  const dName = (t) => (t.distributorId ? label(data.distributorBy.get(key(t.distributorId))) : null);
  const count = (match) => ({
    retailers: records.filter((r) => r.kind === 'retailer' && match(r)).length,
    leads: records.filter((r) => r.kind === 'lead' && match(r)).length,
  });
  const sameCity = (state, city) => (r) => canonicalState(r.state) === state && String(r.city || '').trim().toLowerCase() === String(city).trim().toLowerCase();

  const regions = data.regions.map((region) => {
    const stateNames = [...new Set([...(region.states || []), ...(region.districts || []).map((d) => d.state)])].sort();
    const mine = data.territories.filter((t) => key(t.regionId) === key(region._id));
    return {
      _id: region._id,
      name: region.name,
      code: region.code,
      status: region.status,
      states: stateNames.map((state) => ({
        state,
        wholeState: (region.states || []).includes(state),
        districts: (region.districts || []).filter((d) => d.state === state).map((d) => d.name),
        cities: mine
          .flatMap((t) => (t.cities || []).filter((c) => c.state === state).map((c) => ({ name: c.name, territory: t.name, territoryId: t._id, distributor: dName(t), ...count(sameCity(state, c.name)) })))
          .sort((a, b) => a.name.localeCompare(b.name)),
      })),
    };
  });
  const pincodeTerritories = data.territories
    .filter((t) => (t.pincodes || []).length)
    .map((t) => ({
      territoryId: t._id,
      territory: t.name,
      distributor: dName(t),
      pincodes: t.pincodes.map((p) => ({ pincode: p, ...count((r) => String(r.pincode || '').trim() === p) })),
    }))
    .sort((a, b) => a.territory.localeCompare(b.territory));
  return { regions, pincodeTerritories, unassignedTerritories: data.territories.filter((t) => !t.distributorId).map((t) => t.name) };
}

