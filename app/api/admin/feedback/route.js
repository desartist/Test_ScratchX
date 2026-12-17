// Super_Admin: the feedback inbox. GET ?status=&type=&category=&regionId=&page=
import { ok, errorResponse, requireSuperAdmin } from '@/lib/network/http';
import { feedbackInbox } from '@/lib/services/network/feedbackService';

export async function GET(request) {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    const p = new URL(request.url).searchParams;
    return ok(await feedbackInbox({ status: p.get('status') || 'all', type: p.get('type'), category: p.get('category'), regionId: p.get('regionId'), page: p.get('page') }));
  } catch (err) {
    return errorResponse(err);
  }
}
