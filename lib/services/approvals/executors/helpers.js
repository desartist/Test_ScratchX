// Shared bits for approval executors.
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Session from '@/models/sessionModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { assertInScope } from '@/lib/services/network/scope';

export const opt = (session) => (session ? { session } : {});
export const label = (a) => a?.profile?.companyName || a?.profile?.storeName || a?.name || a?.email || 'account';
export const tidy = (v) => (typeof v === 'string' ? v.trim() : v);

export function requireId(payload, key, what) {
  const id = payload?.[key];
  if (!id || !mongoose.isValidObjectId(id)) throw new ValidationError(`Choose the ${what}.`);
  return String(id);
}

/** The account, provided it is inside `scope` as `kind` (404 otherwise). */
export async function accountInScope(scope, kind, id, session) {
  await assertInScope(scope, kind, id);
  return Account.findById(id).select('-password -passwordHistory').session(session || null).lean();
}

/** Signs an account out everywhere (suspensions and deactivations). */
export function endSessions(accountId, session) {
  return Session.updateMany({ accountId }, { $set: { isActive: false } }, opt(session));
}

export async function setStatus(account, status, session) {
  if (account.status === status) throw new ConflictError(`${label(account)} is already ${status}.`);
  await Account.updateOne({ _id: account._id }, { $set: { status } }, opt(session));
  if (status !== 'active') await endSessions(account._id, session);
  return { before: { status: account.status }, after: { status } };
}

export const snapshotOf = (a) => ({
  name: a.name,
  email: a.email,
  status: a.status,
  role: a.role,
  parentId: a.parentId || null,
  superDistributorId: a.superDistributorId || null,
  companyName: a.profile?.companyName || a.profile?.storeName || null,
});
