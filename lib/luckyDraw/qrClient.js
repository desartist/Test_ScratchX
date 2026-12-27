// Browser helpers for the customer QR entry flow. Nothing here is trusted by the server: the saved
// access is re-checked by the API at every step.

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
