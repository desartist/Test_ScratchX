/**
 * Distributor lifecycle requests from a Super Distributor: appoint, suspend, terminate,
 * and release from their network (TRANSFER_DISTRIBUTOR).
 */
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Territory from '@/models/territoryModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { assertInScope } from '@/lib/services/network/scope';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { releaseDistributorTerritories, updateTerritory } from '@/lib/services/network/territoryService';
import { sendDistributorAppointedEmail } from '@/lib/emailService';
import { canonicalState } from '@/lib/network/indianStates';
import { opt, label, tidy, requireId, accountInScope, setStatus, endSessions, snapshotOf } from './helpers';

const SD_ONLY = ['Super_Distributor'];

export const APPOINT_DISTRIBUTOR = {
  label: 'Appoint a distributor',
  requesterRoles: SD_ONLY,
  async validate(payload, { scope }) {
    const name = tidy(payload?.name);
    const email = tidy(payload?.email)?.toLowerCase();
    const companyName = tidy(payload?.companyName);
    if (!name || !companyName) throw new ValidationError('Add the contact name and company name.');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Enter a valid email address.');
    if (await Account.exists({ email })) throw new ConflictError('An account with this email already exists.');
    let commissionRate = null;
    if (payload?.commissionRate !== undefined && payload.commissionRate !== null && payload.commissionRate !== '') {
      commissionRate = Number(payload.commissionRate);
      if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) throw new ValidationError('Commission must be between 0 and 100.');
    }
    const state = payload?.state ? canonicalState(payload.state) : null;
    if (payload?.state && !state) throw new ValidationError('Pick a valid state.');
    let territoryId = null;
    if (payload?.territoryId) {
      territoryId = requireId(payload, 'territoryId', 'territory');
      await assertInScope(scope, 'territory', territoryId);
      const territory = await Territory.findById(territoryId).lean();
      if (territory.status !== 'active' || territory.distributorId) throw new ConflictError('That territory is not free.');
    }
    return {
      payload: {
        name,
        email,
        phone: tidy(payload?.phone) || null,
        companyName,
        city: tidy(payload?.city) || null,
        state,
        commissionRate,
        territoryId,
        notes: tidy(payload?.notes) || null,
      },
      subjectType: 'Application',
      subjectId: null,
      subjectLabel: companyName,
      snapshot: null,
    };
  },
  async execute(payload, { session, request, approverId }) {
    if (await Account.exists({ email: payload.email }).session(session)) throw new ConflictError('An account with this email already exists.');
    const sdId = request.networkSuperDistributorId;
    const [distributor] = await Account.create(
      [
        {
          name: payload.name,
          email: payload.email,
          phone: payload.phone || undefined,
          role: 'Distributor',
          status: 'active',
          source: 'Internal',
          createdBy: approverId,
          parentId: sdId,
          superDistributorId: sdId,
          profile: { companyName: payload.companyName, territory: payload.city, region: payload.state, commissionRate: payload.commissionRate },
          businessInfo: { businessName: payload.companyName, city: payload.city, state: payload.state },
        },
      ],
      opt(session)
    );
    if (payload.territoryId) await updateTerritory(payload.territoryId, { distributorId: distributor._id }, { session });
    return { distributorId: String(distributor._id), email: distributor.email };
  },
  async after(result, request) {
    await sendDistributorAppointedEmail(result.email, request.payload.name, request.payload.companyName);
  },
};

async function distributorSubject(payload, scope) {
  const id = requireId(payload, 'distributorId', 'distributor');
  const distributor = await accountInScope(scope, 'distributor', id);
  return { id, distributor };
}

export const SUSPEND_DISTRIBUTOR = {
  label: 'Suspend a distributor',
  requesterRoles: SD_ONLY,
  async validate(payload, { scope }) {
    const { id, distributor } = await distributorSubject(payload, scope);
    if (distributor.status !== 'active') throw new ConflictError(`${label(distributor)} is not active.`);
    return { payload: { distributorId: id }, subjectType: 'Account', subjectId: id, subjectLabel: label(distributor), snapshot: snapshotOf(distributor) };
  },
  async execute(payload, { session, requesterScope }) {
    const distributor = await accountInScope(requesterScope, 'distributor', payload.distributorId, session);
    return setStatus(distributor, 'suspended', session);
  },
};

export const TERMINATE_DISTRIBUTOR = {
  label: 'Terminate a distributor',
  requesterRoles: SD_ONLY,
  async validate(payload, { scope }) {
    const { id, distributor } = await distributorSubject(payload, scope);
    if (distributor.status === 'deactivated') throw new ConflictError(`${label(distributor)} is already terminated.`);
    const toId = requireId(payload, 'transferRetailersTo', 'distributor who takes over the retailers');
    if (toId === id) throw new ValidationError('Pick a different distributor to take over.');
    const to = await accountInScope(scope, 'distributor', toId);
    if (to.status !== 'active') throw new ConflictError(`${label(to)} is not active.`);
    return {
      payload: { distributorId: id, transferRetailersTo: toId },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(distributor),
      snapshot: { ...snapshotOf(distributor), takeoverDistributor: label(to) },
    };
  },
  async execute(payload, { session, requesterScope }) {
    const distributor = await accountInScope(requesterScope, 'distributor', payload.distributorId, session);
    const to = await accountInScope(requesterScope, 'distributor', payload.transferRetailersTo, session);
    if (to.status !== 'active') throw new ConflictError(`${label(to)} is not active.`);
    const network = { superDistributorId: to.superDistributorId || null };
    const retailers = await Account.updateMany(
      { role: 'Merchant', parentId: distributor._id },
      { $set: { parentId: to._id, ...network, assignedSalesExecutiveId: null } },
      opt(session)
    );
    const executives = await Account.updateMany(
      { role: 'Sales_Executive', parentId: distributor._id },
      { $set: { parentId: to._id, ...network } },
      opt(session)
    );
    const leads = await Lead.updateMany({ distributorId: distributor._id }, { $set: { distributorId: to._id, assignedTo: null } }, opt(session));
    const territoriesReleased = await releaseDistributorTerritories(distributor._id, { session });
    await Account.updateOne({ _id: distributor._id }, { $set: { status: 'deactivated' } }, opt(session));
    await endSessions(distributor._id, session);
    return {
      retailersMoved: retailers.modifiedCount ?? 0,
      salesExecutivesMoved: executives.modifiedCount ?? 0,
      leadsMoved: leads.modifiedCount ?? 0,
      territoriesReleased,
    };
  },
};

export const TRANSFER_DISTRIBUTOR = {
  label: 'Release a distributor from my network',
  requesterRoles: SD_ONLY,
  async validate(payload, { scope }) {
    const { id, distributor } = await distributorSubject(payload, scope);
    return {
      payload: { distributorId: id, suggestedDestination: tidy(payload?.suggestedDestination) || null },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(distributor),
      snapshot: snapshotOf(distributor),
    };
  },
  // Approval releases the distributor (with its retailers and Sales Executives) from this
  // network; ScratchX then maps it to its new Super Distributor from the admin screens.
  async execute(payload, { session, requesterScope }) {
    await accountInScope(requesterScope, 'distributor', payload.distributorId, session);
    return setDistributorSuperDistributor(payload.distributorId, null, { session });
  },
};
