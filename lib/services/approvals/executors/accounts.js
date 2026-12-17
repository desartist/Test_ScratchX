/** Moves and status changes for retailers, Sales Executives and (reactivation) distributors. */
import { ValidationError, ConflictError, NotFoundError } from '@/lib/errors';
import { assertInScope } from '@/lib/services/network/scope';
import { transferRetailer, transferSalesExecutive } from '@/lib/services/network/hierarchyService';
import { requireId, accountInScope, setStatus, label, snapshotOf } from './helpers';

export const TRANSFER_SALES_EXECUTIVE = {
  label: 'Move a Sales Executive',
  requesterRoles: ['Super_Distributor'],
  async validate(payload, { scope }) {
    const id = requireId(payload, 'salesExecutiveId', 'Sales Executive');
    const toId = requireId(payload, 'toDistributorId', 'distributor to move them to');
    const executive = await accountInScope(scope, 'salesExecutive', id);
    const to = await accountInScope(scope, 'distributor', toId);
    if (String(executive.parentId) === toId) throw new ValidationError('They are already with that distributor.');
    return {
      payload: { salesExecutiveId: id, toDistributorId: toId },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: executive.name || executive.email,
      snapshot: { ...snapshotOf(executive), moveTo: label(to) },
    };
  },
  async execute(payload, { session, requesterScope }) {
    await accountInScope(requesterScope, 'salesExecutive', payload.salesExecutiveId, session);
    await accountInScope(requesterScope, 'distributor', payload.toDistributorId, session);
    return transferSalesExecutive(payload.salesExecutiveId, payload.toDistributorId, { session });
  },
};

export const TRANSFER_RETAILER = {
  label: 'Move a retailer',
  requesterRoles: ['Super_Distributor'],
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const toId = requireId(payload, 'toDistributorId', 'distributor to move it to');
    const retailer = await accountInScope(scope, 'merchant', id);
    const to = await accountInScope(scope, 'distributor', toId);
    if (String(retailer.parentId) === toId) throw new ValidationError('The retailer is already with that distributor.');
    return {
      payload: { merchantId: id, toDistributorId: toId },
      subjectType: 'Account',
      subjectId: id,
      subjectLabel: label(retailer),
      snapshot: { ...snapshotOf(retailer), moveTo: label(to) },
    };
  },
  async execute(payload, { session, requesterScope }) {
    await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    await accountInScope(requesterScope, 'distributor', payload.toDistributorId, session);
    return transferRetailer(payload.merchantId, payload.toDistributorId, { session });
  },
};

export const SUSPEND_RETAILER = {
  label: 'Suspend a retailer',
  requesterRoles: ['Super_Distributor', 'Distributor'],
  async validate(payload, { scope }) {
    const id = requireId(payload, 'merchantId', 'retailer');
    const retailer = await accountInScope(scope, 'merchant', id);
    if (retailer.status !== 'active') throw new ConflictError(`${label(retailer)} is not active.`);
    return { payload: { merchantId: id }, subjectType: 'Account', subjectId: id, subjectLabel: label(retailer), snapshot: snapshotOf(retailer) };
  },
  async execute(payload, { session, requesterScope }) {
    const retailer = await accountInScope(requesterScope, 'merchant', payload.merchantId, session);
    return setStatus(retailer, 'suspended', session);
  },
};

// Which kind of account in the scope `id` is (retailer, Sales Executive or distributor).
async function anyAccountInScope(scope, id, kinds, session) {
  for (const kind of kinds) {
    try {
      await assertInScope(scope, kind, id);
      return { kind, account: await accountInScope(scope, kind, id, session) };
    } catch (error) {
      if (error?.statusCode !== 404) throw error;
    }
  }
  throw new NotFoundError('Account not found');
}

export const REACTIVATE_ACCOUNT = {
  label: 'Reactivate an account',
  requesterRoles: ['Super_Distributor', 'Distributor'],
  async validate(payload, { scope }) {
    const id = requireId(payload, 'accountId', 'account');
    const { kind, account } = await anyAccountInScope(scope, id, ['merchant', 'salesExecutive', 'distributor']);
    if (account.status === 'active') throw new ConflictError(`${label(account)} is already active.`);
    return { payload: { accountId: id, kind }, subjectType: 'Account', subjectId: id, subjectLabel: label(account), snapshot: snapshotOf(account) };
  },
  async execute(payload, { session, requesterScope }) {
    const { account } = await anyAccountInScope(requesterScope, payload.accountId, [payload.kind], session);
    return setStatus(account, 'active', session);
  },
};

export const DEACTIVATE_ACCOUNT = {
  label: 'Deactivate an account',
  requesterRoles: ['Super_Distributor', 'Distributor'],
  // Distributors are ended with TERMINATE_DISTRIBUTOR, which also hands over their retailers.
  async validate(payload, { scope }) {
    const id = requireId(payload, 'accountId', 'account');
    const { kind, account } = await anyAccountInScope(scope, id, ['merchant', 'salesExecutive']);
    if (account.status === 'deactivated') throw new ConflictError(`${label(account)} is already deactivated.`);
    return { payload: { accountId: id, kind }, subjectType: 'Account', subjectId: id, subjectLabel: label(account), snapshot: snapshotOf(account) };
  },
  async execute(payload, { session, requesterScope }) {
    const { account } = await anyAccountInScope(requesterScope, payload.accountId, [payload.kind], session);
    return setStatus(account, 'deactivated', session);
  },
};
