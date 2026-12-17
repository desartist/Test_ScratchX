// GET /api/files/[id] — a stored file (P2 step 0), only to a signed-in account allowed to read it
// (lib/services/network/fileService.js#canRead); 404 for everyone else. ?download=1 saves it.
import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import { errorResponse } from '@/lib/network/http';
import { fileFor, fileResponse } from '@/lib/services/network/fileService';

export async function GET(request, { params }) {
  try {
    await connectDB();
    const { account, error } = await requireAuth();
    if (error) return error;
    const { id } = await params;
    const file = await fileFor(account, id);
    return fileResponse(file, { download: new URL(request.url).searchParams.get('download') === '1' });
  } catch (err) {
    return errorResponse(err);
  }
}
