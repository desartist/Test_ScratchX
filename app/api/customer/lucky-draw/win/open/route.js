import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { clientIp, enforce } from '@/lib/rateLimit';
import { readWinDevice } from '@/lib/luckyDraw/winDevice';
import { openWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';

// POST so the secret link token travels in the body, not in an API URL or access log.
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    await enforce(`ld:win:ip:${clientIp(request)}`, RATE_LIMITS.winLinkPerIp);
    const { token } = await readJson(request);
    return ok(await openWinnerLink({ token, deviceId: readWinDevice(request) }));
  } catch (err) {
    return errorResponse(err);
  }
}
