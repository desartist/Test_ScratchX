import mongoose from 'mongoose';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { ENTRY_STATUSES } from '@/lib/luckyDraw/constants';
import { TICKET_EMAIL_LABEL } from '@/lib/luckyDraw/display';
import { getOwnedCampaign } from './campaignService';
import { recordAudit } from './auditService';

const MAX_LIMIT = 100;
const MAX_EXPORT_ROWS = 50000;
const IST_OFFSET_MS = 330 * 60 * 1000;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "2026-11-21" (an IST calendar day) -> the instant that day starts (or, with end, the next day starts). */
function istDay(value, { end = false } = {}) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw new ValidationError('Dates must look like 2026-11-21');
  const start = new Date(`${value}T00:00:00.000Z`).getTime() - IST_OFFSET_MS;
  if (Number.isNaN(start)) throw new ValidationError('Enter a valid date');
  return new Date(end ? start + 24 * 60 * 60 * 1000 : start);
}

/**
 * The query for the owner's entries table. `q` finds an entry by its id ("SX-2K26-482125", or the
 * older "LD-2026-000123"),
 * its number ("12" or "#12"), the end of the customer's mobile, or part of the name or email.
 * Filters: store, status, and an IST date range (from / to, inclusive).
 */
function entryFilter(campaign, { q = '', storeId = '', status = '', from = '', to = '' } = {}) {
  const filter = { campaignId: campaign._id };

  const term = String(q || '').trim();
  if (term) {
    if (/^(SX-2K\d{2}-\d{6}|LD-\d{4}-\d+)$/i.test(term)) {
      filter.entryCode = term.toUpperCase();
    } else {
      const or = [
        { customerName: { $regex: escapeRegex(term), $options: 'i' } },
        { customerEmail: { $regex: escapeRegex(term), $options: 'i' } },
      ];
      const digits = term.replace(/^#/, '');
      if (/^\d+$/.test(digits)) {
        or.push({ entryNumber: Number(digits) }, { customerPhone: { $regex: `${digits}$` } });
      }
      filter.$or = or;
    }
  }
  if (storeId) {
    if (!mongoose.isValidObjectId(String(storeId))) throw new ValidationError('Choose a store from the list');
    filter.storeId = new mongoose.Types.ObjectId(String(storeId));
  }
  if (status) {
    if (!ENTRY_STATUSES.includes(status)) throw new ValidationError('Choose a status from the list');
    // Entries saved before statuses existed read as eligible.
    filter.status = status === 'eligible' ? { $in: ['eligible', null] } : status;
  }
  const start = istDay(from);
  const end = istDay(to, { end: true });
  if (start || end) {
    filter.createdAt = {};
    if (start) filter.createdAt.$gte = start;
    if (end) filter.createdAt.$lt = end;
  }
  return filter;
}

function shape(entry, storeNames) {
  return {
    _id: entry._id,
    entryCode: entry.entryCode || null,
    entryNumber: entry.entryNumber,
    customerName: entry.customerName,
    customerPhone: entry.customerPhone,
    customerEmail: entry.customerEmail || null,
    billAmount: entry.billAmount ?? null,
    source: entry.source,
    status: entry.status || 'eligible',
    statusReason: entry.statusReason || null,
    verificationMode: entry.verificationMode || null,
    mobileVerified: !!entry.mobileVerified,
    emailVerified: !!entry.emailVerified,
    marketingConsent: !!entry.consents?.marketing?.accepted,
    // The ticket email: { status: sending | sent | failed, tries, at }, or null when none was due.
    ticketEmail: entry.ticketEmail?.status ? { status: entry.ticketEmail.status, tries: entry.ticketEmail.tries, at: entry.ticketEmail.at } : null,
    storeId: entry.storeId,
    storeName: storeNames.get(String(entry.storeId)) || '',
    createdAt: entry.createdAt,
  };
}

/**
 * The owner's entries table, newest number first, a page at a time. `limit` is the page size
 * (up to 100); `total` counts the filtered entries and `overall` every entry in the draw.
 */
export async function listEntries(merchantId, campaignId, options = {}) {
  const campaign = await getOwnedCampaign(merchantId, campaignId);
  return queryEntries(campaign, options);
}

/**
 * One page of a campaign's entries. `extraFilter` narrows it further (the Super Admin's
 * "suspicious only"); `decorate` adds fields to each row.
 */
export async function queryEntries(campaign, { q = '', storeId = '', status = '', from = '', to = '', page = 1, limit = 50 } = {}, { extraFilter = null, decorate = null } = {}) {
  const filter = { ...entryFilter(campaign, { q, storeId, status, from, to }), ...(extraFilter || {}) };
  const size = Math.min(Math.max(1, Number(limit) || 50), MAX_LIMIT);
  const current = Math.max(1, Math.floor(Number(page) || 1));

  const [entries, total, overall] = await Promise.all([
    LuckyDrawEntry.find(filter).sort({ entryNumber: -1 }).skip((current - 1) * size).limit(size).lean(),
    LuckyDrawEntry.countDocuments(filter),
    LuckyDrawEntry.countDocuments({ campaignId: campaign._id }),
  ]);
  const storeNames = new Map(campaign.assignedStores.map((s) => [String(s.storeId), s.storeName]));

  return {
    total,
    overall,
    page: current,
    pageSize: size,
    pages: Math.max(1, Math.ceil(total / size)),
    entries: entries.map((e) => (decorate ? decorate(shape(e, storeNames), e) : shape(e, storeNames))),
  };
}

// A cell that starts with = + - @ (or a tab / carriage return) could run as a formula in Excel.
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const istStamp = (date) => (date ? new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ') : '');

/**
 * Every entry matching the table's filters as CSV, for the owner (full mobile numbers: this is
 * their own customer list). Capped at 50,000 rows.
 */
export async function exportEntriesCsv(merchantId, campaignId, filters = {}) {
  const campaign = await getOwnedCampaign(merchantId, campaignId);
  const filter = entryFilter(campaign, filters);
  const storeNames = new Map(campaign.assignedStores.map((s) => [String(s.storeId), s.storeName]));
  const rows = await LuckyDrawEntry.find(filter).sort({ entryNumber: 1 }).limit(MAX_EXPORT_ROWS).lean();

  const header = ['Entry ID', 'Entry number', 'Name', 'Mobile', 'Email', 'Store', 'Registered (IST)', 'Status', 'Status reason', 'Verified by', 'Verified (code)', 'Marketing consent', 'Bill amount', 'Ticket email'];
  const lines = [header.map(csvCell).join(',')];
  for (const e of rows) {
    const r = shape(e, storeNames);
    lines.push(
      [r.entryCode, r.entryNumber, r.customerName, r.customerPhone, r.customerEmail, r.storeName, istStamp(r.createdAt), r.status, r.statusReason, r.verificationMode || r.source, r.mobileVerified || r.emailVerified ? 'Yes' : 'No', r.marketingConsent ? 'Yes' : 'No', r.billAmount ?? '', TICKET_EMAIL_LABEL[r.ticketEmail?.status] || '']
        .map(csvCell)
        .join(','),
    );
  }
  const slug = campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lucky-draw';
  return { filename: `${slug}-entries.csv`, csv: `﻿${lines.join('\r\n')}\r\n`, rows: rows.length };
}

/**
 * The owner disqualifies an entry (with a reason) or makes it eligible again, while the draw has
 * not run. Disqualified entries are never drawn.
 */
export async function setEntryStatus(merchantId, campaignId, entryId, { status, reason = '', account, now = new Date() }) {
  const campaign = await getOwnedCampaign(merchantId, campaignId);
  return changeEntryStatus(campaign, entryId, { status, reason, account, now });
}

/** The status change itself, for the owner and for a Super Admin investigating a campaign. */
export async function changeEntryStatus(campaign, entryId, { status, reason = '', account, now = new Date() }) {
  requireObjectId(entryId, 'Entry not found');
  if (!['eligible', 'disqualified'].includes(status)) throw new ValidationError('An entry can be eligible or disqualified');
  const text = String(reason || '').trim();
  if (status === 'disqualified' && !text) throw new ValidationError('Say why this entry is disqualified');
  if (text.length > 300) throw new ValidationError('Keep the reason under 300 characters');
  if (['ended', 'cancelled'].includes(campaign.status)) throw new ConflictError('This Lucky Draw is closed, so its entries can no longer change');

  const entry = await LuckyDrawEntry.findOne({ _id: entryId, campaignId: campaign._id }).lean();
  if (!entry) throw new NotFoundError('Entry not found');
  const draw = await LuckyDraw.findById(entry.drawId).select('status reveal').lean();
  if (draw && (draw.status !== 'scheduled' || draw.reveal?.startedAt)) {
    throw new ConflictError('The draw has already run, so entries can no longer change');
  }
  if ((entry.status || 'eligible') === status) throw new ConflictError(`This entry is already ${status}`);

  const updated = await LuckyDrawEntry.findOneAndUpdate(
    { _id: entry._id, status: entry.status ?? { $in: [null, 'eligible'] } },
    { $set: { status, statusReason: status === 'disqualified' ? text : null, statusChangedAt: now, statusChangedByAccountId: account._id } },
    { new: true },
  ).lean();
  if (!updated) throw new ConflictError('This entry was just changed. Refresh to see the latest.');
  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    drawId: entry.drawId,
    action: 'entry_status_changed',
    actorAccountId: account._id,
    actorRole: account.role,
    targetId: entry._id,
    reason: text || null,
    details: { from: entry.status || 'eligible', to: status, entryCode: entry.entryCode || null },
  });
  return shape(updated, new Map(campaign.assignedStores.map((s) => [String(s.storeId), s.storeName])));
}
