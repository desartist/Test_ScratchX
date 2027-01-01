import { readCookie } from './response';
import { WIN_DEVICE_COOKIE, WIN_DEVICE_COOKIE_PATH, WIN_DEVICE_TTL_SECONDS, newDeviceId, validDeviceId } from '@/lib/services/luckyDraw/winnerClaimService';

/** This phone's id for winner prize links (httpOnly cookie, sent only to the winner-link API). */
export const readWinDevice = (request) => validDeviceId(readCookie(request, WIN_DEVICE_COOKIE));

/** The phone's id, creating one when it has none yet (`fresh` says it must be set as a cookie). */
export function winDeviceFor(request) {
  const existing = readWinDevice(request);
  return existing ? { deviceId: existing, fresh: false } : { deviceId: newDeviceId(), fresh: true };
}

export function attachWinDevice(response, deviceId) {
  const parts = [`${WIN_DEVICE_COOKIE}=${deviceId}`, `Path=${WIN_DEVICE_COOKIE_PATH}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${WIN_DEVICE_TTL_SECONDS}`];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  response.headers.append('Set-Cookie', parts.join('; '));
  return response;
}
