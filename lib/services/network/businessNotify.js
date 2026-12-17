/**
 * Business notifications in one place (docs/super-distributor.md, P1 step 14): an in-app
 * Notification for an account, filed under the right owner type for its role, never throwing
 * (a notice must not fail the change it reports). Used for:
 *   lead assigned · task assigned / due / overdue · renewal due · ticket reply / escalation ·
 *   commission approved · payout moves (and approval updates, which predate this helper).
 */
import Notification from '@/models/notificationModel';
import { notificationOwnerType } from '@/lib/ownerType';

/**
 * to: { _id, role } (or { ownerId, ownerType } when the owner type is already known)
 * notice: { type, title, message, actionUrl?, actionText?, severity?, metadata? }
 */
export async function notifyAccount(to, notice) {
  const ownerId = to?._id || to?.ownerId;
  if (!ownerId) return null;
  try {
    return await Notification.create({
      ownerId,
      ownerType: to.ownerType || notificationOwnerType(to.role),
      type: notice.type || 'other',
      title: String(notice.title).slice(0, 200),
      message: String(notice.message || '').slice(0, 500),
      severity: notice.severity || 'info',
      actionUrl: notice.actionUrl || null,
      actionText: notice.actionText || null,
      ...(notice.metadata ? { metadata: notice.metadata } : {}),
    });
  } catch (error) {
    console.error('[businessNotify] notification failed:', error?.message || error);
    return null;
  }
}

/** A lead was given to someone (a Sales Executive, or a distributor by its Super Distributor). */
export function notifyLeadAssigned(to, lead, byName) {
  const route = to.role === 'Sales_Executive' ? '/my-leads' : '/leads';
  return notifyAccount(to, {
    type: 'lead_assigned',
    title: 'New lead for you',
    message: `${lead.businessName}${lead.city ? `, ${lead.city}` : ''}${byName ? ` (from ${byName})` : ''}`,
    actionUrl: route,
    actionText: 'Open leads',
    metadata: { leadId: String(lead._id) },
  });
}
