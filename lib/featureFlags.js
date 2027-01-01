/**
 * Build-time feature flags.
 *
 * These are plain constants so they are safe to import from anywhere — client
 * components, server routes, and the Edge middleware alike. The only import is
 * lib/demoMode.js, which has none itself and works in all of those too.
 */
import { IS_DEMO } from './demoMode.js';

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
 * Lucky Draw as an add-on (docs/lucky-draw-addon-prompt.md): activated with a code sent to the
 * registered mobile, 100 free entries for 30 days, then paid entries. OFF until the owner has approved
 * the launch date, the terms and the rules. While off, its routes answer 404, Lucky Draw works as it
 * always did, and a mobile number changes in Settings without a code.
 *
 * For now on only where it is tried out: under `next dev`, on the demo site (DEMO_MODE), and on the test
 * site, which Vercel builds from the beta_app branch (or any deployment with LUCKY_DRAW_ADDON=true). The live
 * site is built from main, so it is off there. To launch it, change this to `true`.
 *
 * A browser can't see those server variables: app/layout.js writes the answer into the page before any app
 * code runs, as it does for DEMO_MODE.
 */
export const ADDON_FLAG_GLOBAL = '__SX_LUCKY_DRAW_ADDON__';
export const LUCKY_DRAW_ADDON_ENABLED =
  IS_DEMO ||
  process.env.NODE_ENV === 'development' ||
  (typeof window === 'undefined'
    ? process.env.VERCEL_GIT_COMMIT_REF === 'beta_app' || process.env.LUCKY_DRAW_ADDON === 'true'
    : window[ADDON_FLAG_GLOBAL] === true);

/**
 * Lucky Draw customer verification code — sent on WhatsApp only (never by email or SMS).
 * (The name is from when the code was emailed.)
 *
 * While true, a QR entry is only saved after the customer types the 6-digit
 * code sent to their mobile on WhatsApp; the email is optional. Production
 * needs WHATSAPP_API_KEY and VOIXT_CONNECTION_ID, or nobody can enter.
 * Flipping it to false saves QR entries without the code step (entries are then
 * marked mobileVerified: false); the store QR check still applies.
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

/**
 * "Is the customer at the store?" check on the customer scan flow — off.
 *
 * While this is false, every campaign behaves like a wholesale one on the
 * distance check: the customer's location is still CAPTURED (and required —
 * the scan page asks for it and won't continue without it; the participate
 * API still demands valid coordinates and records the distance), but nobody
 * is turned away for being too far from the store. The visit is credited to
 * the nearest assigned store (or the staff member's store from a staff QR).
 *
 *   • app/(client)/scan/[campaignId]/page.js — skips /api/customer/location-verify
 *   • app/api/customer/participate/route.js  — doesn't reject on distance
 *
 * Set to true to enforce the store radius again (250 m + GPS accuracy).
 */
export const CUSTOMER_LOCATION_VALIDATION_ENABLED = false;

/**
 * Ask the customer's browser for GPS on the scan page — off.
 *
 * While this is false the customer never sees the "allow location" popup:
 * the scan page doesn't request GPS at all (wholesale included), and the
 * participate API records an APPROXIMATE location from the customer's IP
 * address instead (lib/ipGeolocation.js — Vercel edge headers, roughly
 * city-level). Participations carry location_source 'ip' and location_city.
 *
 * GPS is still used whenever the store-distance check is on
 * (CUSTOMER_LOCATION_VALIDATION_ENABLED = true), since that needs a precise
 * position. Set this to true to ask for GPS again without enforcing distance.
 */
export const CUSTOMER_GPS_PROMPT_ENABLED = false;

/** Whether the scan page should request GPS at all. */
export const CUSTOMER_GPS_REQUIRED =
  CUSTOMER_LOCATION_VALIDATION_ENABLED || CUSTOMER_GPS_PROMPT_ENABLED;

/**
 * Customer SMS (Lucky Draw entry confirmations, draw-date notices and winner messages) — paused.
 *
 * The owner asked (2026-12-26) for no customer SMS at all until these messages go on WhatsApp
 * (Voixt templates). While this is true nothing is texted to customers: entry confirmations and date
 * notices go by email only, and winners who gave an email are told there. Winners without an email
 * wait, unsent, and are messaged by themselves once SMS (or WhatsApp) is back on. One-time codes are not affected (they go on WhatsApp).
 * CUSTOMER_SMS_ENABLED=true in the environment turns SMS back on without a code change (tests use it).
 */
export const CUSTOMER_SMS_PAUSED = true;
