/** Region and territory requests from a Super Distributor. */
import Region from '@/models/regionModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { assertInScope } from '@/lib/services/network/scope';
import { assignTerritory, expandRegion } from '@/lib/services/network/territoryService';
import { canonicalState } from '@/lib/network/indianStates';
import { tidy, requireId, accountInScope, label } from './helpers';

async function ownRegion(scope, session) {
  const region = await Region.findOne(scope.filters.regions).session(session || null).lean();
  if (!region) throw new ConflictError('You have no region yet. ScratchX assigns it first.');
  return region;
}

export const ASSIGN_TERRITORY = {
  label: 'Recommend a territory',
  requesterRoles: ['Super_Distributor'],
  async validate(payload, { scope }) {
    const distributorId = requireId(payload, 'distributorId', 'distributor');
    const distributor = await accountInScope(scope, 'distributor', distributorId);
    const region = await ownRegion(scope);
    if (payload?.territoryId) {
      const territoryId = requireId(payload, 'territoryId', 'territory');
      await assertInScope(scope, 'territory', territoryId);
      return {
        payload: { distributorId, territoryId },
        subjectType: 'Account',
        subjectId: distributorId,
        subjectLabel: label(distributor),
        snapshot: { distributor: label(distributor), region: region.name },
      };
    }
    const name = tidy(payload?.name);
    const cities = Array.isArray(payload?.cities) ? payload.cities.filter((c) => c?.state && tidy(c?.name)) : [];
    const pincodes = Array.isArray(payload?.pincodes) ? payload.pincodes.map((p) => String(p).trim()).filter(Boolean) : [];
    if (!name) throw new ValidationError('Name the new territory, or pick an existing one.');
    if (!cities.length && !pincodes.length) throw new ValidationError('Add at least one city or pincode.');
    return {
      payload: { distributorId, name, cities, pincodes },
      subjectType: 'Account',
      subjectId: distributorId,
      subjectLabel: label(distributor),
      snapshot: { distributor: label(distributor), region: region.name },
    };
  },
  async execute(payload, { session, requesterScope, approverId }) {
    await accountInScope(requesterScope, 'distributor', payload.distributorId, session);
    const region = await ownRegion(requesterScope, session);
    if (payload.territoryId) await assertInScope(requesterScope, 'territory', payload.territoryId);
    const territory = await assignTerritory(
      { territoryId: payload.territoryId, distributorId: payload.distributorId, regionId: region._id, name: payload.name, cities: payload.cities, pincodes: payload.pincodes },
      { actorId: approverId, session }
    );
    return { territoryId: String(territory._id), name: territory.name };
  },
};

export const EXPAND_REGION = {
  label: 'Expand my region',
  requesterRoles: ['Super_Distributor'],
  async validate(payload, { scope }) {
    const region = await ownRegion(scope);
    const states = (payload?.states || []).map((s) => {
      const name = canonicalState(s);
      if (!name) throw new ValidationError(`"${s}" is not an Indian state or union territory.`);
      return name;
    });
    const districts = (payload?.districts || []).filter((d) => d?.state && tidy(d?.name)).map((d) => ({ state: canonicalState(d.state), name: tidy(d.name) }));
    if (districts.some((d) => !d.state)) throw new ValidationError('Pick a valid state for each district.');
    const newStates = states.filter((s) => !region.states.includes(s));
    if (!newStates.length && !districts.length) throw new ValidationError('Add at least one state or district your region does not have yet.');
    return {
      payload: { states: newStates, districts },
      subjectType: 'Region',
      subjectId: String(region._id),
      subjectLabel: `${region.name} (${region.code})`,
      snapshot: { states: region.states, districts: region.districts },
    };
  },
  async execute(payload, { session, requesterScope }) {
    const region = await ownRegion(requesterScope, session);
    const { after } = await expandRegion(region._id, payload, { session });
    return { states: after.states, districts: after.districts };
  },
};
