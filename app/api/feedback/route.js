// Feedback and feature requests (P1 step 13). GET: mine · POST { type, category, title, body }.
// Super Distributors and Distributors.
import { ok, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { myFeedback, submitFeedback } from '@/lib/services/network/feedbackService';

const ROLES = ['Super_Distributor', 'Distributor'];

export async function GET() {
  try {
    const { account, error } = await requireRoles(ROLES, 'Only Super Distributors and distributors send feedback here');
    if (error) return error;
    return ok({ items: await myFeedback(account) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireRoles(ROLES, 'Only Super Distributors and distributors send feedback here');
    if (error) return error;
    return ok(await submitFeedback(account, (await readJson(request)) || {}), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
