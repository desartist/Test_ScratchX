/**
 * Regions and territories: the only writer of Region, Territory and AreaClaim.
 *
 * Rules (docs/super-distributor.md, section 2):
 *  - A region is a set of states and/or districts given to one Super Distributor.
 *  - A territory is a set of cities and/or pincodes inside one region, given to one Distributor.
 *  - No two ACTIVE regions share a state or district; a state held by one region also
 *    blocks another region from holding a district in it (and the other way round).
 *  - No two ACTIVE territories share a city or pincode.
 *
 * Overlaps are blocked by AreaClaim's unique (kind, value) index. Every write accepts an
 * optional Mongo `session`; inside a transaction (approval execution) everything is
 * atomic. Without one, a failed claim insert removes the claims this call added, so a
 * rejected change never leaves half its claims behind.
 */
import mongoose from 'mongoose';
import Region from '@/models/regionModel';
import Territory from '@/models/territoryModel';
import AreaClaim from '@/models/areaClaimModel';
import Account from '@/models/accountModel';
import { ValidationError, NotFoundError, ConflictError } from '@/lib/errors';
import { canonicalState } from '@/lib/network/indianStates';

const opt = (session) => (session ? { session } : {});
const lc = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const tidy = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');

// ─── Input normalising ────────────────────────────────────────────────────────

function normaliseStates(states = []) {
  if (!Array.isArray(states)) throw new ValidationError('states must be a list');
  const out = [];
  for (const raw of states) {
    const name = canonicalState(raw);
    if (!name) throw new ValidationError(`"${tidy(raw)}" is not an Indian state or union territory.`);
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

// districts / cities: [{ state, name }]
function normalisePlaces(list = [], label) {
  if (!Array.isArray(list)) throw new ValidationError(`${label} must be a list`);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const state = canonicalState(item?.state);
    const name = tidy(item?.name);
    if (!state) throw new ValidationError(`Pick a valid state for ${label.replace(/s$/, '')} "${name || '?'}".`);
    if (!name) throw new ValidationError(`Every ${label.replace(/s$/, '')} needs a name.`);
    const k = `${lc(state)}|${lc(name)}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ state, name });
    }
  }
  return out;
}

function normalisePincodes(list = []) {
  if (!Array.isArray(list)) throw new ValidationError('pincodes must be a list');
  const out = [];
  for (const raw of list) {
    const pin = String(raw ?? '').trim();
    if (!/^[1-9]\d{5}$/.test(pin)) throw new ValidationError(`"${pin}" is not a valid 6-digit pincode.`);
    if (!out.includes(pin)) out.push(pin);
  }
  return out;
}

// ─── Claims ───────────────────────────────────────────────────────────────────

export const placeKey = ({ state, name }) => `${lc(state)}|${lc(name)}`;

function regionClaims(region) {
  return [
    ...region.states.map((s) => ({ kind: 'region_state', value: lc(s) })),
    ...region.districts.map((d) => ({ kind: 'region_district', value: placeKey(d) })),
  ];
}

function territoryClaims(territory) {
  return [
    ...territory.cities.map((c) => ({ kind: 'territory_city', value: placeKey(c) })),
    ...territory.pincodes.map((p) => ({ kind: 'territory_pincode', value: p })),
  ];
}

const KIND_LABEL = {
  region_state: 'state',
  region_district: 'district',
  territory_city: 'city',
  territory_pincode: 'pincode',
};

async function ownerLabel(claim, session) {
  if (!claim) return 'another area';
  const Model = claim.ownerType === 'Region' ? Region : Territory;
  const owner = await Model.findById(claim.ownerId).select('name').session(session || null).lean();
  return owner ? `${claim.ownerType.toLowerCase()} "${owner.name}"` : 'another area';
}

function prettyValue(kind, value) {
  if (kind === 'territory_pincode') return value;
  return value
    .split('|')
    .reverse()
    .map((part) => part.replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(', ');
}

/**
 * Makes the claims held by `owner` exactly `desired`. Adds first, then removes, so a
 * conflict leaves the owner's existing claims untouched.
 */
async function syncClaims({ ownerType, ownerId, regionId }, desired, session) {
  const existing = await AreaClaim.find({ ownerId }).session(session || null).lean();
  const has = new Set(existing.map((c) => `${c.kind}:${c.value}`));
  const want = new Set(desired.map((c) => `${c.kind}:${c.value}`));
  const toAdd = desired.filter((c) => !has.has(`${c.kind}:${c.value}`));
  const toRemove = existing.filter((c) => !want.has(`${c.kind}:${c.value}`));

  if (ownerType === 'Region') await assertNoStateDistrictClash(ownerId, desired, session);

  if (toAdd.length) {
    const docs = toAdd.map((c) => ({ ...c, ownerType, ownerId, regionId }));
    try {
      await AreaClaim.insertMany(docs, { ordered: true, ...opt(session) });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      if (!session) {
        // Standalone server: undo whatever this call managed to insert.
        await AreaClaim.deleteMany({ ownerId, $or: toAdd.map(({ kind, value }) => ({ kind, value })) });
      }
      const { kind, value } = error.keyValue || error.writeErrors?.[0]?.err?.op || {};
      const holder = kind ? await AreaClaim.findOne({ kind, value }).session(session || null).lean() : null;
      throw new ConflictError(
        kind
          ? `The ${KIND_LABEL[kind]} ${prettyValue(kind, value)} already belongs to ${await ownerLabel(holder, session)}.`
          : 'Part of this area already belongs to another region or territory.'
      );
    }
  }
  if (toRemove.length) {
    await AreaClaim.deleteMany({ _id: { $in: toRemove.map((c) => c._id) } }, opt(session));
  }
}

// A whole state in one region and a district of that state in another would overlap.
async function assertNoStateDistrictClash(regionId, desired, session) {
  const others = { ownerId: { $ne: regionId } };
  for (const claim of desired) {
    let clash = null;
    if (claim.kind === 'region_state') {
      const prefix = claim.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      clash = await AreaClaim.findOne({ ...others, kind: 'region_district', value: { $regex: `^${prefix}\\|` } })
        .session(session || null)
        .lean();
    } else if (claim.kind === 'region_district') {
      clash = await AreaClaim.findOne({ ...others, kind: 'region_state', value: claim.value.split('|')[0] })
        .session(session || null)
        .lean();
    }
    if (clash) {
      throw new ConflictError(
        `${prettyValue(claim.kind, claim.value)} overlaps ${prettyValue(clash.kind, clash.value)}, which belongs to ${await ownerLabel(clash, session)}.`
      );
    }
  }
}

// ─── Regions ──────────────────────────────────────────────────────────────────

async function loadRegion(id, session) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Region not found');
  const region = await Region.findById(id).session(session || null);
  if (!region) throw new NotFoundError('Region not found');
  return region;
}

async function loadSuperDistributor(id, session) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Super Distributor not found');
  const sd = await Account.findOne({ _id: id, role: 'Super_Distributor' }).session(session || null);
  if (!sd) throw new NotFoundError('Super Distributor not found');
  return sd;
}

export async function createRegion(input, { actorId = null, session } = {}) {
  const name = tidy(input?.name);
  const code = tidy(input?.code).toUpperCase();
  if (!name) throw new ValidationError('Give the region a name.');
  if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new ValidationError('Use a short code of 2-20 letters, numbers or dashes, like SOUTH-1.');
  const states = normaliseStates(input?.states);
  const districts = normalisePlaces(input?.districts, 'districts');
  if (!states.length && !districts.length) throw new ValidationError('Add at least one state or district.');

  if (await Region.exists({ code }).session(session || null)) throw new ConflictError(`Region code ${code} is already used.`);

  const region = new Region({ name, code, states, districts, exclusive: !!input?.exclusive, createdBy: actorId });
  await syncClaims({ ownerType: 'Region', ownerId: region._id, regionId: region._id }, regionClaims(region), session);
  try {
    await region.save(opt(session));
  } catch (error) {
    if (!session) await AreaClaim.deleteMany({ ownerId: region._id });
    throw error;
  }
  if (input?.superDistributorId) await assignRegionToSuperDistributor(region._id, input.superDistributorId, { session });
  return Region.findById(region._id).session(session || null).lean();
}

/** Updates name, states, districts or exclusive. States/districts may only change while active. */
export async function updateRegion(id, patch, { session } = {}) {
  const region = await loadRegion(id, session);
  const before = region.toObject();
  if (patch.name !== undefined) {
    region.name = tidy(patch.name);
    if (!region.name) throw new ValidationError('Give the region a name.');
  }
  if (patch.exclusive !== undefined) region.exclusive = !!patch.exclusive;
  const areaChanged = patch.states !== undefined || patch.districts !== undefined;
  if (areaChanged) {
    if (patch.states !== undefined) region.states = normaliseStates(patch.states);
    if (patch.districts !== undefined) region.districts = normalisePlaces(patch.districts, 'districts');
    if (!region.states.length && !region.districts.length) throw new ValidationError('Add at least one state or district.');
    if (region.status === 'active') {
      await assertTerritoriesStillInside(region, session);
      await syncClaims({ ownerType: 'Region', ownerId: region._id, regionId: region._id }, regionClaims(region), session);
    }
  }
  await region.save(opt(session));
  return { before, after: region.toObject() };
}

/** Adds states/districts to a region (the EXPAND_REGION approval). */
export async function expandRegion(id, { states = [], districts = [] }, { session } = {}) {
  const region = await loadRegion(id, session);
  return updateRegion(
    id,
    {
      states: [...region.states, ...normaliseStates(states)],
      districts: [...region.districts.map((d) => ({ state: d.state, name: d.name })), ...normalisePlaces(districts, 'districts')],
    },
    { session }
  );
}

async function assertTerritoriesStillInside(region, session) {
  const territories = await Territory.find({ regionId: region._id, status: 'active' }).session(session || null).lean();
  for (const territory of territories) {
    const outside = territory.cities.find((c) => !cityInRegion(region, c));
    if (outside) {
      throw new ConflictError(
        `Territory "${territory.name}" has ${outside.name}, ${outside.state}, which would fall outside this region. Change the territory first.`
      );
    }
  }
}

export async function setRegionStatus(id, status, { session } = {}) {
  if (!['active', 'inactive'].includes(status)) throw new ValidationError('status must be active or inactive');
  const region = await loadRegion(id, session);
  const before = { status: region.status, superDistributorId: region.superDistributorId };
  if (region.status === status) return { before, after: before };

  if (status === 'inactive') {
    // Territories go with it, and the Super Distributor is released.
    const territories = await Territory.find({ regionId: region._id, status: 'active' }).session(session || null);
    for (const territory of territories) await setTerritoryStatus(territory._id, 'inactive', { session });
    await AreaClaim.deleteMany({ ownerId: region._id }, opt(session));
    if (region.superDistributorId) {
      await Account.updateOne({ _id: region.superDistributorId }, { $set: { 'profile.regionId': null } }, opt(session));
    }
    region.superDistributorId = null;
  } else {
    await syncClaims({ ownerType: 'Region', ownerId: region._id, regionId: region._id }, regionClaims(region), session);
  }
  region.status = status;
  await region.save(opt(session));
  return { before, after: { status: region.status, superDistributorId: region.superDistributorId } };
}

/** Gives a region to a Super Distributor, or takes it back with sdId = null. One each way. */
export async function assignRegionToSuperDistributor(regionId, sdId, { session } = {}) {
  const region = await loadRegion(regionId, session);
  const before = { superDistributorId: region.superDistributorId };
  if (sdId) {
    if (region.status !== 'active') throw new ConflictError('Reactivate the region before assigning it.');
    const sd = await loadSuperDistributor(sdId, session);
    if (String(region.superDistributorId || '') === String(sd._id)) return { before, after: before };
    if (region.superDistributorId) throw new ConflictError('This region already has a Super Distributor. Remove them first.');
    const current = await Region.findOne({ superDistributorId: sd._id, _id: { $ne: region._id } }).session(session || null).lean();
    if (current) throw new ConflictError(`${sd.name || sd.email} already has the region "${current.name}".`);
    region.superDistributorId = sd._id;
    await region.save(opt(session));
    await Account.updateOne({ _id: sd._id }, { $set: { 'profile.regionId': region._id } }, opt(session));
  } else if (region.superDistributorId) {
    await Account.updateOne({ _id: region.superDistributorId }, { $set: { 'profile.regionId': null } }, opt(session));
    region.superDistributorId = null;
    await region.save(opt(session));
  }
  return { before, after: { superDistributorId: region.superDistributorId } };
}

// ─── Territories ──────────────────────────────────────────────────────────────

function cityInRegion(region, city) {
  return (
    region.states.includes(city.state) || region.districts.some((d) => d.state === city.state)
  );
}

async function loadTerritory(id, session) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Territory not found');
  const territory = await Territory.findById(id).session(session || null);
  if (!territory) throw new NotFoundError('Territory not found');
  return territory;
}

// A territory's Distributor must belong to the region's Super Distributor (both may be none).
async function assertDistributorFits(region, distributorId, session) {
  if (!distributorId) return null;
  if (!mongoose.isValidObjectId(distributorId)) throw new NotFoundError('Distributor not found');
  const distributor = await Account.findOne({ _id: distributorId, role: 'Distributor' })
    .select('name email superDistributorId status')
    .session(session || null)
    .lean();
  if (!distributor) throw new NotFoundError('Distributor not found');
  if (String(distributor.superDistributorId || '') !== String(region.superDistributorId || '')) {
    throw new ConflictError(
      `${distributor.name || distributor.email} is not in this region's network. Move them under the region's Super Distributor first.`
    );
  }
  return distributor;
}

function checkTerritoryArea(region, cities, pincodes) {
  if (!cities.length && !pincodes.length) throw new ValidationError('Add at least one city or pincode.');
  const outside = cities.find((c) => !cityInRegion(region, c));
  if (outside) throw new ValidationError(`${outside.name}, ${outside.state} is outside the region "${region.name}".`);
}

export async function createTerritory(input, { actorId = null, session } = {}) {
  const region = await loadRegion(input?.regionId, session);
  if (region.status !== 'active') throw new ConflictError('This region is inactive.');
  const name = tidy(input?.name);
  if (!name) throw new ValidationError('Give the territory a name.');
  const cities = normalisePlaces(input?.cities, 'cities');
  const pincodes = normalisePincodes(input?.pincodes);
  checkTerritoryArea(region, cities, pincodes);
  await assertDistributorFits(region, input?.distributorId, session);

  const territory = new Territory({
    name,
    regionId: region._id,
    cities,
    pincodes,
    distributorId: input?.distributorId || null,
    createdBy: actorId,
  });
  await syncClaims({ ownerType: 'Territory', ownerId: territory._id, regionId: region._id }, territoryClaims(territory), session);
  try {
    await territory.save(opt(session));
  } catch (error) {
    if (!session) await AreaClaim.deleteMany({ ownerId: territory._id });
    throw error;
  }
  return territory.toObject();
}

/** Updates name, cities, pincodes or distributorId (null to unassign). */
export async function updateTerritory(id, patch, { session } = {}) {
  const territory = await loadTerritory(id, session);
  const region = await loadRegion(territory.regionId, session);
  const before = territory.toObject();
  if (patch.name !== undefined) {
    territory.name = tidy(patch.name);
    if (!territory.name) throw new ValidationError('Give the territory a name.');
  }
  if (patch.distributorId !== undefined) {
    await assertDistributorFits(region, patch.distributorId, session);
    territory.distributorId = patch.distributorId || null;
  }
  if (patch.cities !== undefined || patch.pincodes !== undefined) {
    if (patch.cities !== undefined) territory.cities = normalisePlaces(patch.cities, 'cities');
    if (patch.pincodes !== undefined) territory.pincodes = normalisePincodes(patch.pincodes);
    checkTerritoryArea(region, territory.cities, territory.pincodes);
    if (territory.status === 'active') {
      await syncClaims({ ownerType: 'Territory', ownerId: territory._id, regionId: region._id }, territoryClaims(territory), session);
    }
  }
  await territory.save(opt(session));
  return { before, after: territory.toObject() };
}

/** The ASSIGN_TERRITORY approval: give an existing territory, or a new one, to a Distributor. */
export async function assignTerritory({ territoryId, distributorId, ...newTerritory }, { actorId, session } = {}) {
  if (territoryId) return (await updateTerritory(territoryId, { distributorId }, { session })).after;
  return createTerritory({ ...newTerritory, distributorId }, { actorId, session });
}

export async function setTerritoryStatus(id, status, { session } = {}) {
  if (!['active', 'inactive'].includes(status)) throw new ValidationError('status must be active or inactive');
  const territory = await loadTerritory(id, session);
  const before = { status: territory.status };
  if (territory.status === status) return { before, after: before };
  if (status === 'inactive') {
    await AreaClaim.deleteMany({ ownerId: territory._id }, opt(session));
  } else {
    const region = await loadRegion(territory.regionId, session);
    if (region.status !== 'active') throw new ConflictError('Reactivate the region first.');
    await syncClaims({ ownerType: 'Territory', ownerId: territory._id, regionId: region._id }, territoryClaims(territory), session);
  }
  territory.status = status;
  await territory.save(opt(session));
  return { before, after: { status } };
}

/**
 * Unassigns a Distributor's territories, e.g. when they move to another Super Distributor
 * or are terminated. Territories stay in their region for someone else.
 * `keepSuperDistributorId`: keep territories whose region belongs to this Super Distributor.
 */
export async function releaseDistributorTerritories(distributorId, { keepSuperDistributorId = undefined, session } = {}) {
  const territories = await Territory.find({ distributorId }).session(session || null);
  let released = 0;
  for (const territory of territories) {
    if (keepSuperDistributorId !== undefined) {
      const region = await Region.findById(territory.regionId).select('superDistributorId').session(session || null).lean();
      if (String(region?.superDistributorId || '') === String(keepSuperDistributorId || '')) continue;
    }
    territory.distributorId = null;
    await territory.save(opt(session));
    released += 1;
  }
  return released;
}

// ─── Lookups (conflict checks) ────────────────────────────────────────────────

async function ownerOf(kind, value) {
  const claim = await AreaClaim.findOne({ kind, value }).lean();
  if (!claim) return null;
  const territory = await Territory.findById(claim.ownerId).lean();
  if (!territory) return null;
  const region = await Region.findById(territory.regionId).select('name code superDistributorId').lean();
  return { territory, region };
}

/** Which active territory (and region) holds this pincode, or null. */
export function findOwnerOfPincode(pincode) {
  return ownerOf('territory_pincode', String(pincode ?? '').trim());
}

/** Which active territory (and region) holds this city, or null. */
export function findOwnerOfCity(state, city) {
  const canonical = canonicalState(state);
  if (!canonical) return Promise.resolve(null);
  return ownerOf('territory_city', placeKey({ state: canonical, name: city }));
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function listRegions({ status } = {}) {
  const query = status ? { status } : {};
  const regions = await Region.find(query).sort({ status: 1, name: 1 }).lean();
  const ids = regions.map((r) => r._id);
  const [sds, counts] = await Promise.all([
    Account.find({ _id: { $in: regions.map((r) => r.superDistributorId).filter(Boolean) } })
      .select('name email profile.companyName status')
      .lean(),
    Territory.aggregate([
      { $match: { regionId: { $in: ids }, status: 'active' } },
      { $group: { _id: '$regionId', territories: { $sum: 1 } } },
    ]),
  ]);
  const sdById = new Map(sds.map((s) => [String(s._id), s]));
  const countById = new Map(counts.map((c) => [String(c._id), c.territories]));
  return regions.map((r) => ({
    ...r,
    superDistributor: r.superDistributorId ? sdById.get(String(r.superDistributorId)) || null : null,
    territoryCount: countById.get(String(r._id)) || 0,
  }));
}

export async function listTerritories({ regionId, distributorId, status } = {}) {
  const query = {};
  if (regionId) query.regionId = regionId;
  if (distributorId) query.distributorId = distributorId;
  if (status) query.status = status;
  const territories = await Territory.find(query).sort({ name: 1 }).lean();
  const distributors = await Account.find({ _id: { $in: territories.map((t) => t.distributorId).filter(Boolean) } })
    .select('name email profile.companyName status')
    .lean();
  const byId = new Map(distributors.map((d) => [String(d._id), d]));
  return territories.map((t) => ({
    ...t,
    distributor: t.distributorId ? byId.get(String(t.distributorId)) || null : null,
  }));
}

export { loadRegion, loadTerritory };
