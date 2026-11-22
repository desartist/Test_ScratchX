// Browser helpers for the customer QR entry flow. Nothing here is trusted by the server: the QR
// token is only peeked at to choose the right first step (staff code or not), and the saved
// access is re-checked by the API at every step.

/** 'printed' | 'dynamic' | null, read from a scanned QR token's payload (no signature check). */
export function qrTokenInfo(token) {
  try {
    const [body] = String(token || '').split('.');
    if (!body) return null;
    const json = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json);
    if (payload.k === 'p') return { kind: 'printed', storeId: payload.s || null };
    if (payload.k === 'd') return { kind: 'dynamic', storeId: payload.s || null };
    return null;
  } catch {
    return null;
  }
}

const accessKey = (campaignId) => `luckyDraw.access.${campaignId}`;

/** The entry access saved for this tab, if it is for this QR and has at least 30 s left. */
export function readSavedAccess(campaignId, qrToken) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(accessKey(campaignId)) || 'null');
    if (!saved?.accessToken) return null;
    if (qrToken && saved.qrToken !== qrToken) return null;
    if (new Date(saved.expiresAt).getTime() - Date.now() < 30 * 1000) return null;
    return saved;
  } catch {
    return null;
  }
}

export function saveAccess(campaignId, access) {
  try {
    window.sessionStorage.setItem(accessKey(campaignId), JSON.stringify(access));
  } catch {
    // Private mode / storage off: a refresh just means scanning again.
  }
}

export function clearAccess(campaignId) {
  try {
    window.sessionStorage.removeItem(accessKey(campaignId));
  } catch {
    // ignore
  }
}

export const maskMobile = (mobile) => `******${String(mobile || '').slice(-4)}`;
