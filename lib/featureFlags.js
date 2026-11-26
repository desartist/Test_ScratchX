/**
 * Build-time feature flags.
 *
 * These are plain constants (no imports, no env lookups) so they are safe to
 * import from anywhere — client components, server routes, and the Edge
 * middleware alike.
 */

/**
 * Sales Executive — hidden until the feature is finished.
 *
 * The backend is in place (the `Sales_Executive` role, /api/distributor/
 * sales-executives, per-executive lead scoping), but the UI is not ready to
 * ship, so every entry point to it is gated on this flag:
 *
 *   • the "Sales Executives" item in the Distributor's Growth Pipeline nav
 *   • the /sales-executives management page
 *   • the "Assigned To" filter and column on /leads
 *   • the assign-to-executive field in the New Lead modal
 *   • the assignee dropdown in the lead detail drawer
 *
 * It also controls WHO MAY CREATE A LEAD. While the feature was being built,
 * creation was deliberately restricted to Sales_Executive ("distributor can
 * see only currently"). With the feature hidden, that rule would leave nobody
 * able to add a lead at all — so while this is false, Distributors create
 * leads themselves. Both the UI check and the API guard read this flag, so
 * they cannot drift apart.
 *
 * Flipping this to true restores the entire feature; nothing was deleted.
 */
export const SALES_EXECUTIVE_ENABLED = false;

/**
 * Cashier (store staff) redemption — switched off: there is no cashier
 * system in use yet.
 *
 * While this is false:
 *   • scratching (reveal) is the final step of a coupon — it is what counts
 *     as "redeemed" everywhere: admin / merchant / distributor / store panels,
 *     their counts and status filters (see lib/redemptionStatus.js);
 *   • quantity-limited reward stock goes down at reveal, once per card
 *     (app/api/customer/participate/[participationId]/reveal);
 *   • the staff "Redeem" button on /redemptions is hidden and
 *     POST /api/store-redemptions refuses with 403.
 *
 * Flipping this to true restores the cashier flow exactly as built: reveal
 * shows as "Revealed", stock moves at the counter, and the Redeem button is
 * back. Cards revealed while this was off already counted against stock, so
 * redeeming them later never takes a second unit (ScratchCardRecord
 * `stock_stage`). Nothing was deleted.
 */
export const CASHIER_REDEMPTION_ENABLED = false;
//  * Lucky Draw — hidden until the feature is finished.
//  *
//  * Every Lucky Draw entry point reads this flag: the Merchant "Lucky Draw" nav
//  * item, the /lucky-draws pages, the public /lucky-draw/[campaignId] page and
//  * all Lucky Draw API routes (which answer 404 while it is false).
//  * Flipping it to true enables the whole feature; nothing is deleted.
//  */
export const LUCKY_DRAW_ENABLED = true;

/**
 * Lucky Draw customer verification code — sent by EMAIL only (no SMS).
 *
 * While true, a QR entry is only saved after the customer types the 6-digit
 * code emailed to them, so email is required on the entry form. Production
 * needs SMTP_HOST (and the other SMTP_* settings) for the code to go out.
 * Flipping it to false saves QR entries without the code step (entries are then
 * marked emailVerified: false); the store QR check still applies.
 */
export const LUCKY_DRAW_EMAIL_OTP_REQUIRED = true;

/**
 * Lucky Draw counter entries (a store user types a customer's entry into the dashboard) — off.
 *
 * While false, every entry is made by the customer on their own phone: they scan the store's QR
 * code (printed QR + 6-digit code, or the live QR screen) and fill in their details, with the QR
 * and mobile checks. So:
 *   • the "Add entry" button and sheet are gone from the retailer's Lucky Draw pages;
 *   • POST /api/lucky-draws/campaigns/:id/entries and the counter draw list answer 404;
 *   • the wizard does not ask for a minimum bill or "one entry per bill" (no bill is entered);
 *   • Physical draws take QR entries too (the winners are still picked in the shop).
 * Flipping it to true brings counter entries back; nothing was deleted.
 */
export const LUCKY_DRAW_COUNTER_ENTRIES_ENABLED = false;
