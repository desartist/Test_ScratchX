// Approval requests (docs/super-distributor.md, "Approvals").
// GET ?box=mine|review|network|inbox&status=&type=&q=&page=   POST { type, payload, reason, documents, submit }
import { ok, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { createRequest, listRequests } from '@/lib/services/approvals/approvalService';

const ROLES = ['Super_Admin', 'Super_Distributor', 'Distributor'];

export async function GET(request) {
  try {
    const { account, error } = await requireRoles(ROLES);
    if (error) return error;
    const p = new URL(request.url).searchParams;
    return ok(
      await listRequests(account, {
        box: p.get('box') || (account.role === 'Super_Admin' ? 'inbox' : 'mine'),
        status: p.get('status') || undefined,
        type: p.get('type') || undefined,
        q: p.get('q') || undefined,
        page: p.get('page'),
        limit: p.get('limit'),
      })
    );
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request) {
  try {
    const { account, error } = await requireRoles(['Super_Distributor', 'Distributor'], 'Only Super Distributors and Distributors raise requests');
    if (error) return error;
    const body = await readJson(request);
    return ok(await createRequest(account, body, { request }), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
