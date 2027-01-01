import { ok, errorResponse, readJson, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { adminSetEntryStatus } from '@/lib/services/luckyDraw/adminService';

/** Disqualifies or reinstates an entry during an investigation. Body: { status, reason }. */
export async function PATCH(request, { params }) {
  try {
    const { error, account } = await requireLuckyDrawAdmin('edit');
    if (error) return error;
    const { id, entryId } = await params;
    const body = await readJson(request);
    return ok(await adminSetEntryStatus(id, entryId, { status: body.status, reason: body.reason, account }));
  } catch (err) {
    return errorResponse(err);
  }
}
