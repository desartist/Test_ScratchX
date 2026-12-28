import { decodeToken, encodeToken } from './tokens';

/**
 * The link behind "View My Ticket" in the emails. It opens the draw page with this one ticket on any
 * phone or computer: the signed token only names the entry, and the page shows what the email already
 * says (name, store, ticket number), never the full mobile number or the email address.
 */
export function ticketUrl({ campaignId, entryId }) {
  const base = String(process.env.APP_URL || '').replace(/\/$/, '');
  if (!base || !campaignId || !entryId) return '';
  return `${base}/lucky-draw/${campaignId}?ticket=${encodeToken({ k: 't', c: String(campaignId), e: String(entryId) })}`;
}

/** The entry id in a genuine ticket link for this campaign, else null. */
export function ticketEntryId(token, campaignId) {
  const payload = decodeToken(token);
  return payload?.k === 't' && String(payload.c) === String(campaignId) ? payload.e : null;
}
