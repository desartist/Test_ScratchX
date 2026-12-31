import mongoose from 'mongoose';
import { ENTRY_SOURCES, ENTRY_STATUSES, GENDERS, VERIFICATION_MODES } from '../lib/luckyDraw/constants.js';

const consentSchema = new mongoose.Schema(
  {
    accepted: { type: Boolean, default: false },
    at: { type: Date, default: null },
    // Which version of the terms text was accepted (lib/luckyDraw/constants.js TERMS_VERSION).
    version: { type: String, default: null },
  },
  { _id: false },
);

const onceEmailSchema = new mongoose.Schema(
  { key: String, tries: { type: Number, default: 0 }, nextTryAt: Date, sentAt: { type: Date, default: null } },
  { _id: false },
);

const luckyDrawEntrySchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true, index: true },
    // Entries point at the scheduled draw, not at a date, so moving the draw date never orphans them.
    drawId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDraw', required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    customerName: { type: String, required: true, trim: true, maxlength: 80 },
    customerPhone: { type: String, required: true, match: /^[0-9]{10}$/ },
    // Optional; null when the customer left it out (and on entries made before it was asked for).
    customerEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    // Only collected when the owner switched the field on for the campaign.
    gender: { type: String, enum: [...GENDERS, null], default: null },
    dateOfBirth: { type: Date, default: null },
    // Participation consent (required). Kept as a plain boolean for older code; the dated record is in consents.
    consent: {
      type: Boolean,
      required: true,
      validate: { validator: (value) => value === true, message: 'Consent is required' },
    },
    consents: {
      participation: { type: consentSchema, default: () => ({}) },
      // Separate, optional: may the store send offers later. Never bundled with participation.
      marketing: { type: consentSchema, default: () => ({}) },
    },
    // The bill this entry is for: typed by staff at the counter, or by the customer on "one entry per
    // bill" draws. Null on one-entry-per-customer QR entries.
    billAmount: { type: Number, min: 0, default: null },
    entriesGranted: { type: Number, required: true, min: 1 },
    // Shown to the customer and written on the paper slip; unique within the campaign.
    entryNumber: { type: Number, required: true, min: 1 },
    // Entry id shown to the customer, e.g. SX-2K26-482125 (random, unique by the index below); older entries
    // have LD-2026-000123, and the oldest none.
    entryCode: { type: String, default: null, trim: true, uppercase: true },
    // qr: the customer scanned the store's QR code. staff: a staff member typed it in at the counter.
    source: { type: String, enum: ENTRY_SOURCES, default: 'qr' },
    // Older entries have no status; they read as eligible (the default).
    status: { type: String, enum: ENTRY_STATUSES, default: 'eligible', index: true },
    statusReason: { type: String, trim: true, maxlength: 300, default: null },
    statusChangedAt: { type: Date, default: null },
    statusChangedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    verificationMode: { type: String, enum: [...VERIFICATION_MODES, null], default: null },
    // The live QR code this entry was made with (one entry per code, by the index below).
    qrCodeId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawQrCode', default: undefined },
    // The lot of add-on entries this one was taken from (luckyDrawCreditLotModel). Absent when entries
    // were not counted: retailers without a limit, and every entry before the add-on.
    creditLotId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCreditLot', default: undefined },
    // Older entries were checked by SMS; new QR entries are checked with a code sent to the email.
    mobileVerified: { type: Boolean, default: false },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    mobileVerifiedAt: { type: Date, default: null },
    // Set to the phone number on campaigns with one entry per customer, so the unique index below
    // stops a second entry from the same number even when two arrive at the same moment.
    customerKey: { type: String, default: undefined },
    addedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    // Keyed hash of the client IP (never the IP itself), so an admin can spot many entries from one device/network.
    clientIpHash: { type: String, default: null, index: true },
    distanceMeters: { type: Number, default: null },
    // The ticket email for this entry (ticketEmailService); absent when the customer gave no email (or before 2026-12-29).
    ticketEmail: {
      type: new mongoose.Schema({ status: { type: String, enum: ['sending', 'sent', 'failed'] }, tries: { type: Number, default: 0 }, at: Date }, { _id: false }),
      default: undefined,
    },
    // Emails that go once per customer for the whole draw (services/luckyDraw/oncePerCustomer): the reminder
    // (`key` is the draw day it was for, so a moved draw gets a new one) and "the winners have been announced".
    drawReminder: { type: onceEmailSchema, default: undefined },
    resultEmail: { type: onceEmailSchema, default: undefined },
    customerLatitude: { type: Number, default: null },
    customerLongitude: { type: Number, default: null },
  },
  { timestamps: true },
);

luckyDrawEntrySchema.index({ drawId: 1, customerPhone: 1, createdAt: -1 });
luckyDrawEntrySchema.index({ campaignId: 1, customerPhone: 1 });
// Partial so older entries with no entryNumber (all null) don't collide on the unique index.
luckyDrawEntrySchema.index({ campaignId: 1, entryNumber: 1 }, { unique: true, partialFilterExpression: { entryNumber: { $type: 'number' } } });
// One entry per customer per campaign (only entries that carry a customerKey).
luckyDrawEntrySchema.index(
  { campaignId: 1, customerKey: 1 },
  { unique: true, name: 'one_entry_per_customer', partialFilterExpression: { customerKey: { $type: 'string' } } },
);
luckyDrawEntrySchema.index(
  { qrCodeId: 1 },
  { unique: true, name: 'one_entry_per_qr', partialFilterExpression: { qrCodeId: { $type: 'objectId' } } },
);
// The cron looks for ticket emails to try again; only entries with one are indexed.
luckyDrawEntrySchema.index({ 'ticketEmail.status': 1 }, { sparse: true });
luckyDrawEntrySchema.index({ entryCode: 1 }, { unique: true, partialFilterExpression: { entryCode: { $type: 'string' } } });

export default mongoose.models.LuckyDrawEntry || mongoose.model('LuckyDrawEntry', luckyDrawEntrySchema);
