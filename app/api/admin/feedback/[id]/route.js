// Super_Admin: PATCH { status?, reply? } — move an item and/or reply (the submitter sees the reply). Audited.
import { ok, errorResponse, readJson, requireSuperAdmin } from '@/lib/network/http';
import { updateFeedback } from '@/lib/services/network/feedbackService';
import { logAdminAction } from '@/lib/services/platformAuditService';

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const { id } = await params;
    const body = (await readJson(request)) || {};
    const { from, doc } = await updateFeedback(account, id, { status: body.status, reply: body.reply });
    await logAdminAction({ account, module: 'Support', action: `Feedback: ${from} → ${doc.status}`, request, targetType: 'Feedback', targetId: doc._id, targetLabel: doc.title, before: { status: from }, after: { status: doc.status, reply: doc.reply }, reason: doc.reply || null });
    return ok(doc);
  } catch (err) {
    return errorResponse(err);
  }
}
