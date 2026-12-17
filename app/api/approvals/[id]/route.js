// One approval request (with history). PATCH edits a draft or a request sent back for changes.
import { ok, errorResponse, readJson, requireRoles } from '@/lib/network/http';
import { getRequestFor, updateRequest, approvalTypeLabels } from '@/lib/services/approvals/approvalService';

const ROLES = ['Super_Admin', 'Super_Distributor', 'Distributor'];

export async function GET(_request, { params }) {
  try {
    const { account, error } = await requireRoles(ROLES);
    if (error) return error;
    const { id } = await params;
    const request = await getRequestFor(account, id);
    return ok({ ...request.toObject(), typeLabel: approvalTypeLabels()[request.type]?.label || request.type });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request, { params }) {
  try {
    const { account, error } = await requireRoles(['Super_Distributor', 'Distributor']);
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    return ok(await updateRequest(account, id, body, { request }));
  } catch (err) {
    return errorResponse(err);
  }
}
