import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { clientIp, enforce } from '@/lib/rateLimit';
import { attachWinDevice, winDeviceFor } from '@/lib/luckyDraw/winDevice';
import { verifyWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';

/** The winner confirms their mobile (WhatsApp code, or the last 4 digits as the fallback); this phone is then locked in. */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    await enforce(`ld:win:verify:ip:${clientIp(request)}`, RATE_LIMITS.winVerifyPerIp);
    const { token, last4, code } = await readJson(request);
    const { deviceId, fresh } = winDeviceFor(request);
    let response;
    try {
      response = ok(await verifyWinnerLink({ token, last4, code, deviceId }));
    } catch (err) {
      response = errorResponse(err);
    }
    // The phone keeps its id even after a wrong try, so it is the same phone next time.
    return fresh ? attachWinDevice(response, deviceId) : response;
  } catch (err) {
    return errorResponse(err);
  }
}
