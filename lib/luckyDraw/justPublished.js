// A draw published in the wizard a moment ago: { id, name, noEntries }. The dashboard, which opens next,
// says so above the draw's QR. Only in this browser tab, and only once.
const KEY = 'ld-just-published';

export function noteJustPublished(draw, storage = globalThis.sessionStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(draw));
  } catch {
    // Private browsing: the dashboard shows the QR without the message.
  }
}

export function readJustPublished(storage = globalThis.sessionStorage) {
  try {
    return JSON.parse(storage.getItem(KEY)) || null;
  } catch {
    return null;
  }
}

export function forgetJustPublished(storage = globalThis.sessionStorage) {
  try {
    storage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
