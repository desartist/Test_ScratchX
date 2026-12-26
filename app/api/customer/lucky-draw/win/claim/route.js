import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { clientIp, enforce } from '@/lib/rateLimit';
import { readWinDevice } from '@/lib/luckyDraw/winDevice';
import { claimWinnerPrize } from '@/lib/services/luckyDraw/winnerClaimService';

/** The winner accepts the terms and claims the prize, on the phone that confirmed the link. */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    await enforce(`ld:win:ip:${clientIp(request)}`, RATE_LIMITS.winLinkPerIp);
    const { token, acceptTerms } = await readJson(request);
    return ok(await claimWinnerPrize({ token, deviceId: readWinDevice(request), acceptTerms }));
  } catch (err) {
    return errorResponse(err);
  }
}
