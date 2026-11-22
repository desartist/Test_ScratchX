import { LUCKY_DRAW_COUNTER_ENTRIES_ENABLED } from '@/lib/featureFlags';
import { ok, errorResponse, requireEntryStaff } from '@/lib/luckyDraw/http';
import { listStaffDraws } from '@/lib/services/luckyDraw/staffEntryService';

/**
 * Open draws for the caller's stores. Default: Physical and Live online draws staff add entries to.
 * ?purpose=qr: Live online and Digital draws customers enter by QR (the QR desk).
 */
export async function GET(request) {
  try {
    const { error, account } = await requireEntryStaff();
    if (error) return error;
    const purpose = request ? new URL(request.url).searchParams.get('purpose') : null;
    // The counter-entry list only exists while counter entries are on.
    if (purpose !== 'qr' && LUCKY_DRAW_COUNTER_ENTRIES_ENABLED !== true) return ok([]);
    return ok(await listStaffDraws(account, new Date(), { purpose: purpose === 'qr' ? 'qr' : 'entries' }));
  } catch (err) {
    return errorResponse(err);
  }
}
