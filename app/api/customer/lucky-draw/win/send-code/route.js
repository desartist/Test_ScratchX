import { connectDB } from '@/lib/connectDB';
import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { RATE_LIMITS } from '@/lib/luckyDraw/constants';
import { clientIp, enforce } from '@/lib/rateLimit';
import { attachWinDevice, winDeviceFor } from '@/lib/luckyDraw/winDevice';
import { sendWinnerCode } from '@/lib/services/luckyDraw/winnerClaimService';

/** The winner asks for a 6-digit code on WhatsApp to open their prize (falls back to the last 4 digits). */
export async function POST(request) {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    await enforce(`ld:win:verify:ip:${clientIp(request)}`, RATE_LIMITS.winVerifyPerIp);
    const { token } = await readJson(request);
    const { deviceId, fresh } = winDeviceFor(request);
    let response;
    try {
      response = ok(await sendWinnerCode({ token, deviceId }));
    } catch (err) {
      response = errorResponse(err);
    }
    return fresh ? attachWinDevice(response, deviceId) : response;
  } catch (err) {
    return errorResponse(err);
  }
}
