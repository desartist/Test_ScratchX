import LuckyDrawAuditLog from '@/models/luckyDrawAuditLogModel';

/**
 * Appends one row to the Lucky Draw audit log. Never throws: a failed audit write is logged but
 * never undoes the action it describes.
 */
export async function recordAudit({ campaignId, merchantId, drawId = null, action, actorAccountId = null, actorRole = null, targetId = null, reason = null, details = {} }) {
  try {
    await LuckyDrawAuditLog.create({ campaignId, merchantId, drawId, action, actorAccountId, actorRole, targetId, reason: reason || null, details });
  } catch (error) {
    console.error('[LuckyDraw] audit log write failed', action, error.message);
  }
}

/** Audit rows, newest first: one campaign's, or the whole platform's (Super Admin). */
export async function listAudit({ campaignId = null, action = null, limit = 100, before = null } = {}) {
  const filter = {};
  if (campaignId) filter.campaignId = campaignId;
  if (action) filter.action = action;
  if (before) filter.createdAt = { $lt: new Date(before) };
  return LuckyDrawAuditLog.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(1, Number(limit) || 100), 500))
    .lean();
}
