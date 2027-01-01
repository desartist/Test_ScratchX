import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import Store from '@/models/storeModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import {
  ALLOWED_RADIUS_METERS,
  ALREADY_REGISTERED_MESSAGE,
  CONFIRMATION_SMS_WINDOW_MS,
  DATE_CHANGE_NOTICE,
  DEFAULT_ENTRY_RULE,
  DUPLICATE_WINDOW_MS,
  ENTRY_SOURCES,
  GENDERS,
  MAX_ACCURACY_BONUS_METERS,
  TERMS_VERSION,
} from '@/lib/luckyDraw/constants';
import { isEmail } from '@/lib/luckyDraw/entryForm';
import { storeHasLocation } from '@/lib/luckyDraw/storeRules';
import { findNearestStore } from './locationCheck';
import { ensureOpenDraw, previousDrawDate } from './openDraw';
import { assertEntriesLeft, saveWithCredit } from './entryCredits';
import { assertStoreTakesEntries, loadOpenCampaign, withCode } from './entryGate';
import { sendSms, messages } from './notifier';
import { sendTicketEmail } from './ticketEmailService';
import { sxCode } from './claimCode';

const MOBILE = /^[0-9]{10}$/;
const rupees = (amount) => `₹${Number(amount).toLocaleString('en-IN')}`;

async function sumEntries(drawId, customerPhone) {
  const [row] = await LuckyDrawEntry.aggregate([
    { $match: { drawId, customerPhone } },
    { $group: { _id: null, total: { $sum: '$entriesGranted' } } },
  ]);
  return row?.total || 0;
}

/** The geofence radius for one check: 250 m plus the phone's GPS accuracy, capped at 200 m. */
export function effectiveRadius(accuracy) {
  const bonus = typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0 ? Math.min(accuracy, MAX_ACCURACY_BONUS_METERS) : 0;
  return ALLOWED_RADIUS_METERS + bonus;
}

/** The draw's store snapshots with each store's current coordinates, so a store moved after publishing is checked where it is now. */
async function withLiveCoordinates(stores) {
  const live = await Store.find({ _id: { $in: stores.map((s) => s.storeId) } }).select('latitude longitude').lean();
  const byId = new Map(live.map((s) => [String(s._id), s]));
  return stores.map((s) => {
    const fresh = byId.get(String(s.storeId));
    return fresh && storeHasLocation(fresh) ? { ...s, latitude: fresh.latitude, longitude: fresh.longitude } : s;
  });
}

const ENTRY_CODE_ATTEMPTS = 8;

/**
 * A new entry id, e.g. SX-2K26-482125: "SX", "2K" and the year's last two digits (IST), then six
 * random digits from crypto.randomInt, so ids can't be guessed from one another (the old
 * LD-2026-000123 ids counted up). Uniqueness comes from the entryCode index; see withUniqueEntryCode.
 */
export function generateEntryCode(now = new Date(), random) {
  return sxCode(now, random);
}

/**
 * Runs create(code) with a fresh random code until one isn't taken: the unique index on entryCode
 * refuses a code already in use, and the next attempt draws another.
 */
export async function withUniqueEntryCode(create, makeCode, attempts = ENTRY_CODE_ATTEMPTS) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await create(makeCode());
    } catch (error) {
      const codeTaken = error?.code === 11000 && error?.keyPattern?.entryCode;
      if (!codeTaken || attempt >= attempts) throw error;
    }
  }
}

function parseOptionalFields(campaign, { gender, dateOfBirth }, now) {
  const modes = { gender: campaign.customerFields?.gender || 'off', dateOfBirth: campaign.customerFields?.dateOfBirth || 'off' };
  const out = { gender: null, dateOfBirth: null };

  if (modes.gender !== 'off' && gender) {
    if (!GENDERS.includes(gender)) throw new ValidationError('Choose a gender from the list');
    out.gender = gender;
  }
  if (modes.gender === 'required' && !out.gender) throw new ValidationError('Choose a gender');

  if (modes.dateOfBirth !== 'off' && dateOfBirth) {
    const dob = new Date(dateOfBirth);
    const age = (now - dob) / (365.25 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(dob.getTime()) || age < 0 || age > 120) throw new ValidationError('Enter a valid date of birth');
    out.dateOfBirth = dob;
  }
  if (modes.dateOfBirth === 'required' && !out.dateOfBirth) throw new ValidationError('Enter your date of birth');
  return out;
}

/** Name, mobile, email, bill and consent checks shared by every entry; nothing is read from the database. */
export function validateEntryInput({ customerName, customerMobile, customerEmail, billAmount = null, consent, source = 'qr' }) {
  if (!ENTRY_SOURCES.includes(source)) throw new ValidationError('Unknown entry source');
  const name = String(customerName || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new ValidationError(source === 'staff' ? "Enter the customer's name (2 to 80 characters)" : 'Enter your name (2 to 80 characters)');
  }
  if (!MOBILE.test(String(customerMobile || ''))) throw new ValidationError('Mobile number must be exactly 10 digits');
  // Email is optional; when given it must be valid.
  const email = String(customerEmail ?? '').trim().toLowerCase();
  if (email && !isEmail(email)) {
    throw new ValidationError(source === 'staff' ? "Enter a valid email address for the customer, or leave it empty" : 'Enter a valid email address, or leave it empty');
  }
  const billGiven = billAmount !== null && billAmount !== undefined;
  if (source === 'staff' && !billGiven) throw new ValidationError('Enter a valid bill amount');
  if (billGiven && (typeof billAmount !== 'number' || !Number.isFinite(billAmount) || billAmount < 0)) {
    throw new ValidationError('Enter a valid bill amount');
  }
  if (consent !== true) {
    throw new ValidationError(source === 'staff' ? 'Confirm the customer agreed to take part in this draw' : 'Please accept the participation terms to enter the draw');
  }
  return { name, email: email || null, billGiven };
}

const alreadyRegistered = (source) =>
  withCode(
    new ConflictError(source === 'staff' ? 'This mobile number is already entered in this Lucky Draw.' : ALREADY_REGISTERED_MESSAGE),
    'ALREADY_REGISTERED',
  );

/**
 * Saves one entry. Every path ends here, so every rule lives here.
 *
 * source 'qr': the customer scanned a store QR and passed the store check (the live QR,
 * see verificationService) and, normally, the mobile OTP. `storeId` is the store the server
 * verified, never one the browser picked. `requireLocation` campaigns also run the GPS geofence.
 * source 'staff': a staff member typed it in at the counter at `storeId`, bill amount included.
 *
 * Entry rule: one_per_customer (default) allows one entry per mobile number per campaign across
 * all stores (unique index on customerKey); one_per_bill allows one per qualifying bill, and QR
 * entries on those draws need the bill amount.
 */
export async function createEntry(input, now = new Date()) {
  const {
    campaignId,
    customerName,
    customerMobile,
    customerEmail,
    billAmount = null,
    consent,
    marketingConsent = false,
    gender = null,
    dateOfBirth = null,
    latitude,
    longitude,
    accuracy = null,
    source = 'qr',
    storeId = null,
    addedByAccountId = null,
    skipLocationCheck = false,
    verificationMode = null,
    qrCodeId = null,
    mobileVerified = false,
    emailVerified = false,
    clientIpHash = null,
  } = input;

  const { name, email, billGiven } = validateEntryInput({ customerName, customerMobile, customerEmail, billAmount, consent, source });

  const campaign = await loadOpenCampaign(campaignId, now, source);
  // One entry per bill: a customer's QR entry is for one bill, so the bill amount is needed.
  if (source === 'qr' && (campaign.entryRule || DEFAULT_ENTRY_RULE) === 'one_per_bill' && (!billGiven || billAmount <= 0)) {
    throw new ValidationError('Enter the bill amount');
  }
  if (billGiven && billAmount < campaign.minBillAmount) {
    throw new ValidationError(`Bills of ${rupees(campaign.minBillAmount)} or more can enter this draw`);
  }
  const optional = parseOptionalFields(campaign, { gender, dateOfBirth }, now);

  if (!storeId) {
    throw source === 'staff'
      ? new ValidationError('Choose one of the stores in this draw')
      : withCode(new ValidationError('Please scan the QR code at the store to enter.'), 'SCAN_AGAIN');
  }
  const store = await assertStoreTakesEntries(campaign, storeId);

  let distanceMeters = null;
  if (source === 'qr' && campaign.requireLocation === true && !skipLocationCheck) {
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      throw new ValidationError('Location is required to enter this draw');
    }
    const nearest = findNearestStore(await withLiveCoordinates([store]), latitude, longitude);
    if (!nearest) {
      throw new ValidationError('This QR code is not valid at your current location. Please visit a participating store.');
    }
    const radius = effectiveRadius(accuracy);
    if (nearest.distance > radius) {
      throw new ValidationError(
        `It looks like you're about ${nearest.distance}m away from the store. Head a little closer — you need to be within ${Math.round(radius)}m to enter.`,
      );
    }
    distanceMeters = nearest.distance;
  }

  const onePerCustomer = (campaign.entryRule || DEFAULT_ENTRY_RULE) === 'one_per_customer';
  if (onePerCustomer) {
    if (await LuckyDrawEntry.exists({ campaignId: campaign._id, customerPhone: customerMobile })) throw alreadyRegistered(source);
  }

  const draw = await ensureOpenDraw(campaign, now);

  if (!onePerCustomer) {
    // Same number and the same bill (or, for QR entries, any entry) within a minute is a double submit.
    const duplicate = await LuckyDrawEntry.findOne({
      drawId: draw._id,
      customerPhone: customerMobile,
      billAmount: billGiven ? billAmount : null,
      createdAt: { $gte: new Date(now.getTime() - DUPLICATE_WINDOW_MS) },
    }).lean();
    if (duplicate) {
      throw new ConflictError('This bill was just submitted. Please wait a minute before submitting again.');
    }
  }

  // With the add-on, an entry uses up one of the business's entries. None left: refused here already.
  const { counted } = await assertEntriesLeft(campaign.merchantId, now);

  // $inc is atomic, so two entries saved at the same moment never share a number.
  const counter = await LuckyDrawCampaign.findOneAndUpdate(
    { _id: campaign._id },
    { $inc: { entryCounter: 1 } },
    { new: true, projection: { entryCounter: 1 } },
  ).lean();

  let entry;
  try {
    const fields = (entryCode) => ({
      campaignId: campaign._id,
      drawId: draw._id,
      storeId: store.storeId,
      customerName: name,
      customerPhone: customerMobile,
      customerEmail: email,
      gender: optional.gender,
      dateOfBirth: optional.dateOfBirth,
      consent: true,
      consents: {
        participation: { accepted: true, at: now, version: TERMS_VERSION },
        marketing: { accepted: marketingConsent === true, at: marketingConsent === true ? now : null, version: marketingConsent === true ? TERMS_VERSION : null },
      },
      billAmount: billGiven ? billAmount : null,
      entriesGranted: 1,
      entryNumber: counter.entryCounter,
      entryCode,
      source,
      status: 'eligible',
      verificationMode: verificationMode || (source === 'staff' ? 'staff_entry' : null),
      qrCodeId: qrCodeId || undefined,
      mobileVerified: mobileVerified === true,
      mobileVerifiedAt: mobileVerified === true ? now : null,
      emailVerified: emailVerified === true,
      emailVerifiedAt: emailVerified === true ? now : null,
      // The unique index on { campaignId, customerKey } is what really stops two entries
      // from one number arriving at the same moment.
      customerKey: onePerCustomer ? customerMobile : undefined,
      addedByAccountId: source === 'staff' ? addedByAccountId : null,
      distanceMeters,
      clientIpHash: source === 'qr' ? clientIpHash : null,
      customerLatitude: source === 'qr' && typeof latitude === 'number' ? latitude : null,
      customerLongitude: source === 'qr' && typeof longitude === 'number' ? longitude : null,
    });
    // A taken entry code starts the whole step again, so an entry and its credit are always saved together.
    entry = await withUniqueEntryCode(
      (entryCode) =>
        counted
          ? saveWithCredit({
              merchantId: campaign.merchantId,
              now,
              save: async ({ _id, creditLotId, session }) => (await LuckyDrawEntry.create([{ _id, ...fields(entryCode), creditLotId }], { session }))[0],
              remove: (_id) => LuckyDrawEntry.deleteOne({ _id }),
            })
          : LuckyDrawEntry.create(fields(entryCode)),
      () => generateEntryCode(now),
    );
  } catch (error) {
    if (error?.code === 11000 && error?.keyPattern?.customerKey) throw alreadyRegistered(source);
    if (error?.code === 11000 && error?.keyPattern?.qrCodeId) {
      throw withCode(new ConflictError('This QR code has already been used. Please scan the new code on the store screen.'), 'QR_USED');
    }
    throw error;
  }

  return {
    entry: entry.toObject(),
    entryNumber: entry.entryNumber,
    entryCode: entry.entryCode,
    billAmount: entry.billAmount ?? null,
    entriesGranted: 1,
    totalEntries: await sumEntries(draw._id, customerMobile),
    drawDate: draw.drawDate,
    drawId: draw._id,
    campaignName: campaign.name,
    totalPrizes: (campaign.prizeTiers || []).reduce((sum, p) => sum + (p.quantity || 1), 0),
    storeName: store.storeName,
    storeCity: store.city || null,
    registeredAt: entry.createdAt,
  };
}

/**
 * True when this phone has had at most one entry in the last 10 minutes
 * (the one just created). Stops an entry form being used to send
 * repeated SMS to somebody else's number.
 */
export async function shouldSendConfirmation({ drawId, customerPhone, now = new Date() }) {
  const recent = await LuckyDrawEntry.countDocuments({
    drawId,
    customerPhone,
    createdAt: { $gte: new Date(now.getTime() - CONFIRMATION_SMS_WINDOW_MS) },
  });
  return recent <= 1;
}

/**
 * Emails and texts an entry's ticket. Never throws: the entry stands. Returns { smsSent, emailSent }.
 *
 * Email: every entry gets its own, with its own ticket number, when the number was `verified` (each
 * such entry also needed its own live QR scan). From the second entry on it says "One More Entry!"
 * and lists all their tickets in the draw.
 * Unverified entries (the counter form), and every SMS: at most once per number per 10 minutes, so a
 * form can't be used to message a stranger again and again.
 */
export async function confirmEntry({ entryId = null, verified = false, drawId, customerPhone, customerEmail = null, campaignName, entryNumber = null, entryCode = null, storeName = null, drawDate, campaignId = null, customerName = null, storeCity = null, registeredAt = null, billAmount = null, totalPrizes = null, now = new Date() }) {
  const result = { smsSent: false, emailSent: false };
  let withinLimit = false;
  try {
    withinLimit = await shouldSendConfirmation({ drawId, customerPhone, now });
  } catch (error) {
    console.error('[LuckyDraw] confirmation check failed', error.message);
  }

  if (customerEmail && (verified || withinLimit)) {
    try {
      result.emailSent = await sendTicketEmail({
        entryId,
        to: customerEmail,
        verified,
        drawId,
        customerPhone,
        data: { campaignName, entryNumber, entryCode, storeName, drawDate, campaignId, customerName, storeCity, registeredAt, billAmount, totalPrizes },
      });
    } catch (error) {
      console.error('[LuckyDraw] ticket email failed', error.message);
    }
  }
  if (!withinLimit) return result;
  try {
    await sendSms(customerPhone, messages.entryConfirmation({ campaignName, entries: 1, entryCode, drawDate }));
    result.smsSent = true;
  } catch (error) {
    if (!error.paused) console.error('[LuckyDraw] confirmation SMS failed', error.message);
  }
  return result;
}

/** confirmEntry, answering only whether the SMS went out. */
export async function sendEntryConfirmation(args) {
  return (await confirmEntry(args)).smsSent;
}

export async function getEntryStatus({ campaignId, customerMobile }) {
  if (!MOBILE.test(String(customerMobile || ''))) throw new ValidationError('Mobile number must be exactly 10 digits');
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findById(campaignId).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');

  const [draw, revealing] = await Promise.all([
    LuckyDraw.findOne({ campaignId, status: 'scheduled' }).lean(),
    // A live reveal that has started but not finished: some winners are still hidden.
    LuckyDraw.exists({ campaignId, 'reveal.startedAt': { $exists: true }, 'reveal.completedAt': { $exists: false } }),
  ]);
  // A campaign has one draw, so its entries are this number's entries, before and after the draw.
  const totalEntries = await LuckyDrawEntry.countDocuments({ campaignId: campaign._id, customerPhone: customerMobile });

  // Live reveal winners are not told before their prize is revealed on the reveal page.
  const wins = await LuckyDrawWinner.find({ campaignId, customerPhone: customerMobile, hiddenUntilReveal: { $ne: true }, supersededAt: null })
    .sort({ createdAt: -1 })
    .lean();

  return {
    campaignName: campaign.name,
    campaignStatus: campaign.status,
    drawStatus: draw?.status ?? null,
    drawDate: draw?.drawDate ?? null,
    previousDrawDate: previousDrawDate(draw),
    totalEntries,
    revealInProgress: !!revealing,
    notice: DATE_CHANGE_NOTICE,
    // Claim codes are deliberately not returned: anyone who knows a phone number can call this.
    wins: wins.map((w) => ({
      rank: w.rank,
      prizeDescription: w.prizeDescription,
      status: w.status,
      expiresAt: w.expiresAt,
    })),
  };
}
