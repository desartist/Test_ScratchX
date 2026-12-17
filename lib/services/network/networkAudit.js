/**
 * Audit records for network writes by Super Distributors, Distributors and Sales
 * Executives (spec KRA 17). Same store and shape as Super_Admin's actions
 * (PlatformAuditLog via logAdminAction), so one Audit Logs screen shows both; the
 * record carries the actor's real role. Never throws: a failed audit write must never
 * undo or block the action itself.
 */
import { logAdminAction } from '@/lib/services/platformAuditService';

export function auditNetworkWrite({ account, module, action, request, targetType, targetId, targetLabel, before, after, reason }) {
  return logAdminAction({ account, module, action, request, targetType, targetId, targetLabel, before, after, reason });
}
