import { errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { entryQuery } from '@/lib/luckyDraw/entryQuery';
import { exportEntriesCsv } from '@/lib/services/luckyDraw/entryListService';

/** The entries table (same filters) as a CSV download. Store owner only: it has full mobile numbers. */
export async function GET(request, { params }) {
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    const { page, limit, ...filters } = entryQuery(request);
    const { filename, csv } = await exportEntriesCsv(merchantId, id, filters);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
