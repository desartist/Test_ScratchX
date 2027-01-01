import { createQrCode } from '@/lib/services/luckyDraw/qrCodeService';
import { encodeToken, liveQrToken } from '@/lib/luckyDraw/tokens';
import { POST as verify } from '@/app/api/customer/lucky-draw/verify/route';

let ipSeq = 0;
/** A fresh client IP per call keeps per-IP rate limits out of tests that are not about them. */
export const nextIp = () => `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

/** A JSON POST as the browser sends it, with the entry session cookie and client IP. */
export function postAs(url, body, { cookie = null, ip = nextIp() } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip };
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

export const storeIdOf = (campaign, index = 0) => String(campaign.assignedStores[index].storeId);
/** A new live QR of its own (many per store, so tests don't have to scan the store screen's one). */
export async function liveToken(campaign, index = 0, now = Date.now()) {
  const storeId = storeIdOf(campaign, index);
  const code = await createQrCode({ campaignId: campaign._id, storeId, source: 'demo', now: new Date(now) });
  return liveQrToken(code._id);
}
/** What an old printed poster carries: genuine, but no longer a way in. */
export const printedToken = (campaign, index = 0) => encodeToken({ k: 'p', c: String(campaign._id), s: storeIdOf(campaign, index) });

/** Runs the QR check with a live (dynamic) QR and returns the access token and the session cookie. */
export async function verifiedAccess(campaign, { index = 0, token = null, ip } = {}) {
  const res = await verify(
    postAs('/api/customer/lucky-draw/verify', { campaignId: String(campaign._id), token: token || (await liveToken(campaign, index)) }, { ip }),
  );
  const json = await res.json();
  if (res.status !== 200) throw new Error(`verify failed ${res.status}: ${json.error}`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { accessToken: json.data.accessToken, cookie, data: json.data };
}
