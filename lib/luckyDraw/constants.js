// Shared Lucky Draw constants. No imports: this file is also loaded by the
// Mongoose model files, which run under plain Node in scripts/sync-indexes.mjs.

export const DATE_CHANGE_NOTICE = 'The store may change the draw date. You will always see the latest date here.';

export const CLAIM_EXPIRY_DAYS = 30;
// The QR geofence, as in the scratch campaign flow (app/api/customer/location-verify): 250 m from the store,
// plus the phone's own GPS accuracy, capped so a spoofed accuracy can't switch the check off.
export const ALLOWED_RADIUS_METERS = 250;
export const MAX_ACCURACY_BONUS_METERS = 200;
export const IST_OFFSET_MINUTES = 330;
export const DUPLICATE_WINDOW_MS = 60 * 1000;
export const CONFIRMATION_SMS_WINDOW_MS = 10 * 60 * 1000;

export const MAX_PRIZE_CATEGORIES = 20;
export const MAX_TOTAL_WINNERS = 1000;
export const MAX_PRIZE_IMAGE_BYTES = 200 * 1024;
// The campaign banner on the customer page (a wider picture than a prize).
export const MAX_BANNER_IMAGE_BYTES = 400 * 1024;
// cancelled: stopped by the owner before the draw ran; entries are kept but never drawn.
// suspended: stopped by a Super Admin (entries and draws blocked until they lift it).
export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'ended', 'cancelled', 'suspended'];
// Recorded on every draw, so an audit can tell how its winners were chosen.
export const DRAW_ALGORITHM_VERSION = 'csprng-weighted-v2';
export const DRAW_STATUSES = ['scheduled', 'running', 'completed', 'cancelled'];
// claimed: the customer opened their prize link, accepted the terms and tapped Claim (physical draws
// picked from slips need this before the store can hand the prize over).
export const WINNER_STATUSES = ['pending', 'notified', 'claimed', 'redeemed', 'expired'];
// The owner's follow-up with a winner, alongside the claim-code status above. Set automatically
// where the system knows (selected, contacted / contact_pending after the SMS, prize_delivered on
// redemption) and by the owner for the rest.
export const WINNER_WORKFLOW_STATUSES = [
  'selected',
  'contact_pending',
  'contacted',
  'verification_pending',
  'confirmed',
  'prize_delivered',
  'rejected',
  'unreachable',
];

// How a draw runs (chosen in step 1 of the create wizard, locked after publishing):
//  physical:    customers enter by QR; the draw is held in the shop and the owner picks the winners.
//  live_online: customers scan the QR or staff type entries in; ScratchX picks, the owner reveals the smallest prize first and the Grand last.
//  digital:     customers scan the QR only; the owner presses Run draw and ScratchX picks every winner at once.
export const DRAW_TYPES = ['physical', 'live_online', 'digital'];
export const STAFF_ENTRY_DRAW_TYPES = ['physical', 'live_online'];
// Every draw type takes entries from customers scanning the store QR (counter entries are an
// optional extra, see LUCKY_DRAW_COUNTER_ENTRIES_ENABLED).
export const QR_ENTRY_DRAW_TYPES = ['physical', 'live_online', 'digital'];
export const ENTRY_SOURCES = ['qr', 'staff'];
// Anyone who works at the merchant's stores may type in an entry (the same roles that redeem prizes).
export const ENTRY_ROLES = ['Merchant', 'Manager', 'Store_Manager', 'Store_Staff'];
// Prize levels: rank 1 is the grand prize (always one winner); 2nd and 3rd are required and can have many winners;
// smaller prizes (4th, 5th, …) are optional, up to MAX_PRIZE_CATEGORIES levels in all.
export const PRIZE_RANKS = { GRAND: 1, SECOND: 2, THIRD: 3 };
export const REQUIRED_PRIZE_LEVELS = 3;

// ── Entries ────────────────────────────────────────────────────────────────
// one_per_customer (default): one entry per mobile number per campaign, across every store, enforced by a
// unique index. one_per_bill: the original rule, one entry per qualifying bill.
export const ENTRY_RULES = ['one_per_customer', 'one_per_bill'];
export const DEFAULT_ENTRY_RULE = 'one_per_customer';
export const ENTRY_STATUSES = ['pending_verification', 'eligible', 'disqualified', 'winner', 'non_winner'];
// Only these entries go into a draw.
export const DRAWABLE_ENTRY_STATUSES = ['eligible'];
// Query filter for entries a draw may pick. $nin (not $in) so entries saved before statuses existed still count.
export const DRAWABLE_ENTRY_FILTER = { status: { $nin: ['pending_verification', 'disqualified'] } };
// How the entry proved the customer was at the store. 'staff_otp' (printed QR + staff code) is only on
// entries from before the live QR became the only way in.
export const VERIFICATION_MODES = ['staff_otp', 'dynamic_qr', 'staff_entry'];
// Optional customer fields the owner can switch on.
export const CUSTOMER_FIELD_MODES = ['off', 'optional', 'required'];
export const GENDERS = ['female', 'male', 'other', 'prefer_not_to_say'];
// Bump when the participation terms text changes; stored with each entry's consent.
export const TERMS_VERSION = '2026-12-29';
export const ALREADY_REGISTERED_MESSAGE = 'You have already registered for this Lucky Draw. Your entry is already confirmed.';

// ── QR verification ────────────────────────────────────────────────────────
// Live QR on a screen: one customer and one entry per code. It changes when a customer scans it.
// A code nobody has scanned for this long is swapped for a new one, so a photo of it can't be used days later…
export const LIVE_QR_IDLE_MS = 10 * 60 * 1000;
// …and can still be scanned for this long after that, by a customer who was just scanning it.
export const LIVE_QR_GRACE_MS = 30 * 1000;
// How often the store's screen asks whether its code was scanned.
export const LIVE_QR_POLL_MS = 2 * 1000;
// How long a code's record is kept.
export const LIVE_QR_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// After the QR checks out, the customer has this long to fill in the form and verify the mobile number.
export const ENTRY_AUTH_TTL_MS = 20 * 60 * 1000;
export const ENTRY_SESSION_COOKIE = 'ld_sid';

// ── Customer verification code (on WhatsApp) ─────────────────────────────────────────────────
// The names say EMAIL from when codes were emailed; codes now go on WhatsApp only.
export const EMAIL_OTP_TTL_MS = 5 * 60 * 1000;
export const EMAIL_OTP_MAX_ATTEMPTS = 5;
export const EMAIL_OTP_RESEND_MS = 60 * 1000;

// ── Rate limits (public endpoints) ─────────────────────────────────────────
// [max requests, window] per key. Kept in one place so they are easy to tune.
// Everyone on a store's Wi-Fi (and many phones on one mobile network) shares an IP address, so the entry
// limits per IP fit a busy store: about 120 customers an hour. What stops abuse is the single-use QR, and
// the limits per scan and per number.
const MIN = 60 * 1000;
export const RATE_LIMITS = {
  verifyPerIp: [120, 10 * MIN],
  emailOtpSendPerScan: [5, 60 * MIN],
  emailOtpSendPerPhone: [5, 60 * MIN],
  emailOtpSendPerIp: [120, 60 * MIN],
  emailOtpFailuresPerEmail: [10, 60 * MIN],
  participatePerIp: [60, 10 * MIN],
  statusPerIp: [30, 10 * MIN],
  winLinkPerIp: [60, 10 * MIN],
  winVerifyPerIp: [20, 10 * MIN],
};

// ── Audit and corrections ──────────────────────────────────────────────────
export const AUDIT_ACTIONS = [
  'campaign_published',
  'campaign_paused',
  'campaign_resumed',
  'campaign_cancelled',
  'campaign_deleted',
  'campaign_suspended',
  'campaign_unsuspended',
  'draw_completed',
  'entry_status_changed',
  'winner_status_changed',
  'redraw_requested',
  'redraw_approved',
  'redraw_declined',
  'winner_replaced',
  // Physical draws: the owner records winners one at a time from the slips drawn in the shop.
  'winner_picked',
  'winner_pick_undone',
  'slips_downloaded',
  'winner_claimed',
  'winner_link_resent',
  'winner_link_reset',
];
// The store can send a winner's prize link again at most this often.
export const WIN_LINK_RESEND_GAP_MS = 60 * 1000;
// The winner's prize link: wrong last-4-digit tries before it locks, and for how long.
export const WIN_VERIFY_MAX_FAILURES = 5;
export const WIN_VERIFY_LOCK_MS = 30 * 60 * 1000;
// Physical draws: after each pick the owner has this long to undo it before the winner is messaged.
export const PICK_UNDO_WINDOW_MS = 60 * 1000;
// A winner can only be replaced once the owner has marked them one of these.
export const REPLACEABLE_WINNER_STATUSES = ['rejected', 'unreachable'];
export const REDRAW_REQUEST_STATUSES = ['pending', 'approved', 'declined'];
