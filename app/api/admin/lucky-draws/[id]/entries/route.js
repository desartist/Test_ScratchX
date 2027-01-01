import { ok, errorResponse, requireLuckyDrawAdmin } from '@/lib/luckyDraw/http';
import { entryQuery } from '@/lib/luckyDraw/entryQuery';
import { getAdminEntries } from '@/lib/services/luckyDraw/adminService';

/** Entries for investigation (masked contacts, with flags). Same filters as the owner's table plus ?suspicious=1. */
export async function GET(request, { params }) {
  try {
    const { error } = await requireLuckyDrawAdmin('view');
    if (error) return error;
    const { id } = await params;
    const suspicious = new URL(request.url).searchParams.get('suspicious') === '1';
    return ok(await getAdminEntries(id, { ...entryQuery(request), suspicious }));
  } catch (err) {
    return errorResponse(err);
  }
}
