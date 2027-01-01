// How the store's live QR screen reacts to what the server answers. Pure, so it can be tested
// without a browser (hooks/useLiveQr.js, used by app/(dashboard)/lucky-draws/qr/live and the dashboard's QR card).

import { IS_DEMO } from '@/lib/demoMode';

// The server hasn't answered for this long: the code on screen may already be used, so it is dimmed.
export const STALE_AFTER_MS = 10 * 1000;
// How long "Scanned!" shows after a customer scans.
export const SCANNED_NOTE_MS = 2500;
// One request may take this long before it counts as failed.
export const REQUEST_TIMEOUT_MS = 8 * 1000;

const NOT_TAKING_ENTRIES = {
  NOT_OPEN: 'Entries are paused',
  NOT_STARTED: 'Entries haven’t started yet',
  ENDED: 'Entries are closed',
  STORE_INACTIVE: 'This store isn’t taking entries',
  NO_ENTRIES: 'No entries available',
};

// What the owner can do about it (`details.action` from the server). Entries can't be bought yet, so
// adding them goes through support (which the demo site doesn't have).
const ACTIONS = {
  activate: { href: '/lucky-draws/addon', label: 'View Add-on' },
  add: IS_DEMO ? null : { href: '/support', label: 'Contact support' },
};

/**
 * What a failed request means for the screen:
 *   offline     keep the code, try again soon (it is dimmed once it is stale)
 *   closed      no customer can enter now: hide the code, and look again now and then in case entries reopen
 *   signed_out  hide the code and stop: someone has to sign in
 *   blocked     hide the code and stop: this account, draw or store is wrong
 * retryMs is null when there is nothing to retry.
 */
export function screenProblem(error) {
  const status = Number(error?.status) || 0;
  if (status === 401) return { kind: 'signed_out', title: 'You’re signed out', text: 'Sign in again to show the live QR.', retryMs: null };
  const title = NOT_TAKING_ENTRIES[error?.code];
  if (title) {
    const action = ACTIONS[error.details?.action];
    return { kind: 'closed', title, text: error.message, ...(action ? { action } : {}), retryMs: 15 * 1000 };
  }
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { kind: 'blocked', title: 'The live QR can’t be shown', text: error.message, retryMs: null };
  }
  return { kind: 'offline', title: 'Reconnecting…', text: error?.message || '', retryMs: 3000 };
}
