/**
 * Super Distributor accounts, as managed by Super_Admin: create, update profile and
 * status, and read the list and detail views. Network moves live in hierarchyService,
 * regions and territories in territoryService.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import Session from '@/models/sessionModel';
import passwordService from '@/lib/passwordService';
import { ValidationError, NotFoundError, ConflictError } from '@/lib/errors';
import { listSuperDistributorDistributors } from './hierarchyService';
import { listTerritories } from './territoryService';

const SAFE_FIELDS = '-password -passwordHistory -__v';
const STATUSES = ['active', 'inactive', 'suspended'];
const tidy = (value) => (typeof value === 'string' ? value.trim() : value);

function parseDate(value, label) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ValidationError(`${label} is not a valid date.`);
  return date;
}

function parseRate(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new ValidationError('Override commission must be between 0 and 100.');
  return rate;
}

// The profile fields Super_Admin may set, validated. Undefined = leave unchanged.
function profileUpdates(input) {
  const out = {};
  if (input.companyName !== undefined) out['profile.companyName'] = tidy(input.companyName) || null;
  const start = parseDate(input.appointmentStart, 'Appointment start');
  const end = parseDate(input.appointmentEnd, 'Appointment end');
  if (start !== undefined) out['profile.appointmentStart'] = start;
  if (end !== undefined) out['profile.appointmentEnd'] = end;
  const rate = parseRate(input.overrideCommissionRate);
  if (rate !== undefined) out['profile.overrideCommissionRate'] = rate;
  if (input.canRegisterRetailers !== undefined) out['profile.canRegisterRetailers'] = !!input.canRegisterRetailers;
  // "Authorized" access (P1 step 14): unmasked contacts and outstanding payments.
  if (input.canViewContacts !== undefined) out['profile.canViewContacts'] = !!input.canViewContacts;
  if (input.canViewOutstandingPayments !== undefined) out['profile.canViewOutstandingPayments'] = !!input.canViewOutstandingPayments;
  if (input.agreementDocUrl !== undefined) {
    const url = tidy(input.agreementDocUrl) || null;
    if (url && !/^https?:\/\//i.test(url)) throw new ValidationError('The agreement link must start with http:// or https://');
    out['profile.agreementDocUrl'] = url;
  }
  return out;
}

function checkTerm(start, end) {
  if (start && end && end < start) throw new ValidationError('The appointment must end after it starts.');
}

export async function createSuperDistributor(input, { actorId }) {
  const name = tidy(input?.name);
  const email = tidy(input?.email)?.toLowerCase();
  const password = input?.password;
  if (!name || !email || !password) throw new ValidationError('Name, email and password are required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Enter a valid email address.');
  const policy = passwordService.validatePasswordPolicy(password);
  if (!policy.isValid) throw new ValidationError(`Password: ${policy.errors.join(', ')}`);

  const profile = profileUpdates(input);
  checkTerm(profile['profile.appointmentStart'], profile['profile.appointmentEnd']);

  if (await Account.exists({ email })) throw new ConflictError('An account with this email already exists.');

  const account = new Account({
    name,
    email,
    phone: tidy(input?.phone) || undefined,
    password: await passwordService.hashPassword(password),
    role: 'Super_Distributor',
    status: 'active',
    source: 'Internal',
    isEmailVerified: true,
    emailVerifiedAt: new Date(),
    createdBy: actorId,
    parentId: null,
  });
  for (const [path, value] of Object.entries(profile)) account.set(path, value);
  try {
    await account.save();
  } catch (error) {
    if (error?.code === 11000) throw new ConflictError('An account with this email or phone already exists.');
    throw error;
  }
  return Account.findById(account._id).select(SAFE_FIELDS).lean();
}

async function loadSuperDistributor(id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Super Distributor not found');
  const sd = await Account.findOne({ _id: id, role: 'Super_Distributor' }).select(SAFE_FIELDS);
  if (!sd) throw new NotFoundError('Super Distributor not found');
  return sd;
}

/** Profile fields, name/phone, and status (suspending or deactivating signs them out everywhere). */
export async function updateSuperDistributor(id, input) {
  const sd = await loadSuperDistributor(id);
  const before = sd.toObject();
  const set = profileUpdates(input);
  if (input.name !== undefined) {
    const name = tidy(input.name);
    if (!name) throw new ValidationError('Name cannot be empty.');
    set.name = name;
  }
  if (input.phone !== undefined) set.phone = tidy(input.phone) || null;
  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status)) throw new ValidationError('Status must be active, inactive or suspended.');
    set.status = input.status;
  }
  checkTerm(
    set['profile.appointmentStart'] !== undefined ? set['profile.appointmentStart'] : sd.profile?.appointmentStart,
    set['profile.appointmentEnd'] !== undefined ? set['profile.appointmentEnd'] : sd.profile?.appointmentEnd
  );
  if (!Object.keys(set).length) throw new ValidationError('Nothing to change.');

  const after = await Account.findByIdAndUpdate(sd._id, { $set: set }, { new: true, runValidators: true })
    .select(SAFE_FIELDS)
    .lean();
  if (set.status && set.status !== 'active') await Session.updateMany({ accountId: sd._id }, { isActive: false });
  return { before, after };
}

export async function listSuperDistributors({ search = '', status = '' } = {}) {
  const query = { role: 'Super_Distributor' };
  if (status) query.status = status;
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ name: rx }, { email: rx }, { 'profile.companyName': rx }];
  }
  const sds = await Account.find(query).select(SAFE_FIELDS).sort({ createdAt: -1 }).lean();
  const ids = sds.map((s) => s._id);
  const [regions, counts] = await Promise.all([
    Region.find({ superDistributorId: { $in: ids } }).select('name code states superDistributorId status').lean(),
    Account.aggregate([
      { $match: { superDistributorId: { $in: ids }, role: { $in: ['Distributor', 'Merchant', 'Sales_Executive'] } } },
      { $group: { _id: { sd: '$superDistributorId', role: '$role' }, n: { $sum: 1 } } },
    ]),
  ]);
  const count = (id, role) => counts.find((c) => String(c._id.sd) === String(id) && c._id.role === role)?.n || 0;
  return sds.map((sd) => ({
    ...sd,
    region: regions.find((r) => String(r.superDistributorId) === String(sd._id)) || null,
    distributorCount: count(sd._id, 'Distributor'),
    retailerCount: count(sd._id, 'Merchant'),
    salesExecutiveCount: count(sd._id, 'Sales_Executive'),
  }));
}

export async function getSuperDistributorDetail(id) {
  const sd = (await loadSuperDistributor(id)).toObject();
  const region = await Region.findOne({ superDistributorId: sd._id }).lean();
  const [distributors, territories, availableDistributors] = await Promise.all([
    listSuperDistributorDistributors(sd._id),
    region ? listTerritories({ regionId: region._id }) : [],
    // Distributors not under any Super Distributor, for the "Add distributors" picker.
    Account.find({ role: 'Distributor', superDistributorId: null, isDeleted: { $ne: true } })
      .select('name email status profile.companyName')
      .sort({ name: 1 })
      .limit(500)
      .lean(),
  ]);
  return { superDistributor: sd, region, territories, distributors, availableDistributors };
}

export { loadSuperDistributor };
