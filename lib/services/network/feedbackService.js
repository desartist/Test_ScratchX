/**
 * Feedback and feature requests (docs/super-distributor.md, P1 step 13).
 * Super Distributors and Distributors submit and see their own; ScratchX triages them in an
 * inbox (new → reviewing → planned → done | declined) with an optional reply the submitter sees.
 */
import mongoose from 'mongoose';
import Feedback, { FEEDBACK_TYPES, FEEDBACK_STATUSES, FEEDBACK_CATEGORIES } from '@/models/feedbackModel';
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import Notification from '@/models/notificationModel';
import { ValidationError, NotFoundError, AuthorizationError, ConflictError } from '@/lib/errors';
import { notificationOwnerType } from '@/lib/ownerType';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const company = (a) => a?.profile?.companyName || a?.name || a?.email || '—';
const STATUS_TEXT = { new: 'new', reviewing: 'being reviewed', planned: 'planned', done: 'done', declined: 'declined' };

export async function submitFeedback(actor, input = {}) {
  if (!['Super_Distributor', 'Distributor'].includes(actor.role)) throw new AuthorizationError('Only Super Distributors and distributors send feedback here.');
  if (!FEEDBACK_TYPES.includes(input.type)) throw new ValidationError('Choose feedback or a feature request.');
  if (!FEEDBACK_CATEGORIES.includes(input.category)) throw new ValidationError('Choose a category.');
  const title = clean(input.title, 200);
  const body = clean(input.body, 5000);
  if (!title || !body) throw new ValidationError('Add a title and describe it.');
  const me = await Account.findById(actor._id).select('role superDistributorId').lean();
  const sdId = me.role === 'Super_Distributor' ? me._id : me.superDistributorId || null;
  const region = sdId ? await Region.findOne({ superDistributorId: sdId }).select('name').lean() : null;
  const doc = await Feedback.create({
    submitterId: me._id,
    submitterRole: me.role,
    superDistributorId: sdId,
    regionId: region?._id || null,
    regionName: region?.name || null,
    type: input.type,
    category: input.category,
    title,
    body,
    history: [{ from: null, to: 'new', byId: me._id, byName: actor.name || actor.email }],
  });
  return doc.toObject();
}

export async function myFeedback(actor) {
  return Feedback.find({ submitterId: actor._id }).select('-history').sort({ createdAt: -1 }).limit(100).lean();
}

/** ScratchX's inbox. filter: { status, type, category, regionId } */
export async function feedbackInbox({ status, type, category, regionId, page = 1, limit = 50 } = {}) {
  const query = {
    ...(status && status !== 'all' ? { status } : {}),
    ...(type && FEEDBACK_TYPES.includes(type) ? { type } : {}),
    ...(category && FEEDBACK_CATEGORIES.includes(category) ? { category } : {}),
    ...(regionId && mongoose.isValidObjectId(regionId) ? { regionId: new mongoose.Types.ObjectId(regionId) } : {}),
  };
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
  const [items, total, counts, regions] = await Promise.all([
    Feedback.find(query).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).lean(),
    Feedback.countDocuments(query),
    Feedback.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Feedback.aggregate([{ $match: { regionId: { $ne: null } } }, { $group: { _id: '$regionId', name: { $first: '$regionName' } } }]),
  ]);
  const people = await Account.find({ _id: { $in: items.map((i) => i.submitterId) } }).select('name email profile.companyName').lean();
  const by = new Map(people.map((a) => [String(a._id), a]));
  return {
    total,
    page: p,
    limit: l,
    counts: Object.fromEntries(FEEDBACK_STATUSES.map((s) => [s, counts.find((c) => c._id === s)?.n || 0])),
    regions: regions.map((r) => ({ _id: r._id, name: r.name })),
    items: items.map((i) => ({ ...i, submitter: company(by.get(String(i.submitterId))) })),
  };
}

/** ScratchX moves an item and/or replies; the submitter is told. */
export async function updateFeedback(admin, id, { status, reply } = {}) {
  if (admin.role !== 'Super_Admin') throw new AuthorizationError('Only ScratchX triages feedback.');
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('Not found');
  if (status !== undefined && !FEEDBACK_STATUSES.includes(status)) throw new ValidationError('Unknown status');
  const doc = await Feedback.findById(id);
  if (!doc) throw new NotFoundError('Not found');
  const from = doc.status;
  const newReply = reply === undefined ? undefined : clean(reply, 2000) || null;
  if ((status === undefined || status === from) && (newReply === undefined || newReply === doc.reply)) throw new ConflictError('Nothing changed.');
  if (status !== undefined) doc.status = status;
  if (newReply !== undefined) doc.reply = newReply;
  doc.history.push({ from, to: doc.status, byId: admin._id, byName: admin.name || admin.email, note: newReply || null });
  await doc.save();
  try {
    await Notification.create({
      ownerId: doc.submitterId,
      ownerType: notificationOwnerType(doc.submitterRole),
      type: 'other',
      title: doc.status !== from ? `Your ${doc.type === 'feature_request' ? 'feature request' : 'feedback'} is ${STATUS_TEXT[doc.status]}` : 'ScratchX replied to your feedback',
      message: `${doc.title}${doc.reply ? `: ${doc.reply}` : ''}`.slice(0, 300),
      actionUrl: '/feedback',
      actionText: 'Open',
    });
  } catch (error) {
    console.error('[feedbackService] notification failed:', error);
  }
  return { from, doc: doc.toObject() };
}
