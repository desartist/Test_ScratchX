import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { clientIp, enforce } from '@/lib/rateLimit';
import { getEntryStatus } from '@/lib/services/luckyDraw/entryService';

// POST (not GET) so the phone number never appears in a URL or access log.
// The result never includes claim codes; winners receive theirs by SMS only.
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    // Rate-limited per IP so the lookup cannot be used to sweep through phone numbers.
    await enforce(`ld:status:ip:${clientIp(request)}`, RATE_LIMITS.statusPerIp);
    const { campaignId, customerMobile } = await readJson(request);
    return ok(await getEntryStatus({ campaignId, customerMobile }));
  } catch (err) {
    return errorResponse(err);
  }
}
