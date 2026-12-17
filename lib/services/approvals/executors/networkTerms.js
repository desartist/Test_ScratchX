/**
 * A Super Distributor's own terms (docs/super-distributor.md, P1 step 12):
 *  - GRANT_EXCLUSIVITY: their region becomes exclusive (Region.exclusive).
 *  - APPOINTMENT_TERM_CHANGE: their appointment start / end dates. An "expired documents"
 *    compliance flag raised for the old end date stays until ScratchX resolves it.
 */
import Region from '@/models/regionModel';
import Account from '@/models/accountModel';
import { ValidationError, ConflictError } from '@/lib/errors';
import { opt } from './helpers';

const DAY = 24 * 60 * 60 * 1000;

async function regionOf(superDistributorId, session) {
  const region = await Region.findOne({ superDistributorId, status: 'active' }).session(session || null).lean();
  if (!region) throw new ConflictError('You have no active region yet.');
  return region;
}

export const GRANT_EXCLUSIVITY = {
  label: 'Make my region exclusive',
  requesterRoles: ['Super_Distributor'],
  async validate(_payload, { requester }) {
    const region = await regionOf(requester._id);
    if (region.exclusive) throw new ConflictError('Your region is already exclusive.');
    return { payload: {}, subjectType: 'Region', subjectId: String(region._id), subjectLabel: region.name, snapshot: { region: region.name, exclusive: false } };
  },
  async execute(_payload, { session, request }) {
    const region = await regionOf(request.requesterId, session);
    const done = await Region.updateOne({ _id: region._id, exclusive: { $ne: true } }, { $set: { exclusive: true } }, opt(session));
    if (done.modifiedCount !== 1) throw new ConflictError('The region is already exclusive.');
    return { regionId: String(region._id), before: { exclusive: false }, after: { exclusive: true } };
  },
};

function parseDates(payload, current) {
  const start = payload?.appointmentStart ? new Date(payload.appointmentStart) : current.appointmentStart ? new Date(current.appointmentStart) : null;
  const end = payload?.appointmentEnd ? new Date(payload.appointmentEnd) : null;
  if (!end || Number.isNaN(end.getTime())) throw new ValidationError('Pick the new appointment end date.');
  if (start && Number.isNaN(start.getTime())) throw new ValidationError('The start date isn’t valid.');
  if (start && end <= start) throw new ValidationError('The appointment must end after it starts.');
  if (end <= new Date()) throw new ValidationError('The new end date must be in the future.');
  if (start && end - start > 10 * 366 * DAY) throw new ValidationError('An appointment can run at most 10 years.');
  return { start, end };
}

export const APPOINTMENT_TERM_CHANGE = {
  label: 'Change my appointment dates',
  requesterRoles: ['Super_Distributor'],
  async validate(payload, { requester }) {
    const me = await Account.findById(requester._id).select('profile.appointmentStart profile.appointmentEnd').lean();
    const { start, end } = parseDates(payload, me.profile || {});
    return {
      payload: { appointmentStart: start ? start.toISOString() : null, appointmentEnd: end.toISOString() },
      subjectType: 'Account',
      subjectId: String(requester._id),
      subjectLabel: 'Appointment dates',
      snapshot: { appointmentStart: me.profile?.appointmentStart || null, appointmentEnd: me.profile?.appointmentEnd || null },
    };
  },
  async execute(payload, { session, request }) {
    const me = await Account.findById(request.requesterId).select('profile.appointmentStart profile.appointmentEnd').session(session).lean();
    const { start, end } = parseDates(payload, me.profile || {});
    await Account.updateOne({ _id: request.requesterId }, { $set: { 'profile.appointmentStart': start, 'profile.appointmentEnd': end } }, opt(session));
    return { before: { appointmentStart: me.profile?.appointmentStart || null, appointmentEnd: me.profile?.appointmentEnd || null }, after: { appointmentStart: start, appointmentEnd: end } };
  },
};
