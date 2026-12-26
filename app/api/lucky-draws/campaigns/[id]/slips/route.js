import { errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { entrySlipsPdf } from '@/lib/services/luckyDraw/slipsService';

/** Physical draw: the entry slips (name + entry ID only) as a printable A4 PDF. Store owner only. */
export async function GET(_request, { params }) {
  try {
    const { error, merchantId, account } = await requireMerchant();
    if (error) return error;
    const { id } = await params;
    const { filename, bytes } = await entrySlipsPdf(merchantId, id, { accountId: account._id });
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
