import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { requireObjectId } from '@/lib/luckyDraw/ids';
import { DRAWABLE_ENTRY_FILTER } from '@/lib/luckyDraw/constants';
import { recordAudit } from './auditService';

/*
 * Physical draws: a printable A4 PDF of entry slips. The owner prints it, cuts along the dashed lines
 * and puts the slips in a bowl. Each slip carries only the customer's name and entry ID, nothing else
 * (no mobile, email, bill or store), because the slips are handled in public.
 */

export const MAX_SLIPS = 20000;

const PAGE = { width: 595.28, height: 841.89 }; // A4 portrait, in points
const COLS = 3;
const ROWS = 8;
const MARGIN_X = 28;
const GRID_TOP = PAGE.height - 57;
const GRID_BOTTOM = 24;
const CELL_W = (PAGE.width - MARGIN_X * 2) / COLS;
const CELL_H = (GRID_TOP - GRID_BOTTOM) / ROWS;
export const SLIPS_PER_PAGE = COLS * ROWS;

// Layout as in the owner's sample (ScratchX_Physical_Lucky_Draw_Entry_Slips_Sample.pdf): a small grey
// "SX-2K26", the six digits large and bold, the name under them; header and footer lines in grey.
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.38, 0.38, 0.38);
const CUT = rgb(0.72, 0.72, 0.72);
const WARN = rgb(0.78, 0.25, 0.12);
const SX_CODE = /^(SX-2K\d{2})-(\d{6})$/;

/** "SX-2K26-482100" → { prefix: "SX-2K26", number: "482100" }; anything else is all number. */
function splitCode(code) {
  const match = String(code || '').match(SX_CODE);
  return match ? { prefix: match[1], number: match[2] } : { prefix: '', number: String(code || '-') };
}

const stamp = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/**
 * The standard PDF fonts only cover Latin letters. Characters they can't draw (for example a name
 * typed in Devanagari or Gujarati) are left out; a slip whose name has nothing left shows just its ID.
 */
function drawable(font, text, cache) {
  let out = '';
  // Dates from Intl use narrow no-break spaces, which the standard fonts lack.
  for (const ch of String(text || '').replace(/[\u00a0\u2007\u202f]/g, ' ')) {
    if (!cache.has(ch)) {
      try {
        font.encodeText(ch);
        cache.set(ch, true);
      } catch {
        cache.set(ch, false);
      }
    }
    if (cache.get(ch)) out += ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Shortens text with "…" until it fits the width. */
function fit(font, text, size, maxWidth) {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function centered(page, font, text, size, cx, y, color) {
  page.drawText(text, { x: cx - font.widthOfTextAtSize(text, size) / 2, y, size, font, color });
}

function drawCutLines(page, rows) {
  const dash = { thickness: 0.6, color: CUT, dashArray: [3, 3] };
  const bottom = GRID_TOP - rows * CELL_H;
  for (let r = 0; r <= rows; r += 1) {
    const y = GRID_TOP - r * CELL_H;
    page.drawLine({ start: { x: MARGIN_X, y }, end: { x: PAGE.width - MARGIN_X, y }, ...dash });
  }
  for (let c = 0; c <= COLS; c += 1) {
    const x = MARGIN_X + c * CELL_W;
    page.drawLine({ start: { x, y: GRID_TOP }, end: { x, y: bottom }, ...dash });
  }
}

/** Builds the PDF. `entries`: [{ customerName, entryCode }], already in print order. */
export async function buildSlipsPdf({ title, entries, generatedAt = new Date(), entriesOpen = false }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${title} - entry slips`);
  pdf.setProducer('ScratchX');
  pdf.setCreator('ScratchX');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cache = new Map();

  const safeTitle = drawable(bold, title, cache) || 'Lucky Draw';
  const pages = Math.max(1, Math.ceil(entries.length / SLIPS_PER_PAGE));
  const asOf = drawable(regular, `${entries.length.toLocaleString('en-IN')} ${entries.length === 1 ? 'entry' : 'entries'}  |  as of ${stamp.format(generatedAt)}`, cache);

  for (let p = 0; p < pages; p += 1) {
    const page = pdf.addPage([PAGE.width, PAGE.height]);
    const slice = entries.slice(p * SLIPS_PER_PAGE, (p + 1) * SLIPS_PER_PAGE);

    // Header, above the cut area.
    const pageNo = `Page ${p + 1} of ${pages}`;
    const right = `${asOf}  |  ${pageNo}`;
    const rightWidth = regular.widthOfTextAtSize(right, 7.5);
    page.drawText(fit(bold, `${safeTitle} | Entry slips`, 9.5, PAGE.width - MARGIN_X * 2 - rightWidth - 16), { x: MARGIN_X, y: PAGE.height - 31, size: 9.5, font: bold, color: INK });
    page.drawText(right, { x: PAGE.width - MARGIN_X - rightWidth, y: PAGE.height - 31, size: 7.5, font: regular, color: MUTED });

    const rows = Math.max(1, Math.ceil(slice.length / COLS));
    if (slice.length) drawCutLines(page, rows);

    // Footer, under the cut area.
    const footY = GRID_TOP - rows * CELL_H - 12;
    page.drawText('Cut along the dashed lines.', { x: MARGIN_X, y: footY, size: 6.5, font: regular, color: MUTED });
    if (entriesOpen) {
      const warn = 'Entries are still open: later entries are not on these slips.';
      page.drawText(warn, { x: PAGE.width - MARGIN_X - regular.widthOfTextAtSize(warn, 6.5), y: footY, size: 6.5, font: regular, color: WARN });
    }

    slice.forEach((entry, i) => {
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const cx = MARGIN_X + col * CELL_W + CELL_W / 2;
      const cy = GRID_TOP - row * CELL_H - CELL_H / 2;
      const { prefix, number } = splitCode(drawable(bold, entry.entryCode, cache));
      const name = drawable(regular, entry.customerName, cache);
      // The group (prefix, number, name) sits in the middle of the slip; a missing part closes the gap.
      const top = cy + (prefix ? 22 : 12);
      if (prefix) centered(page, regular, prefix, 9.5, cx, top - 9, MUTED);
      centered(page, bold, fit(bold, number, 24, CELL_W - 16), 24, cx, top - (prefix ? 32 : 22), INK);
      if (name) centered(page, regular, fit(regular, name, 10.5, CELL_W - 16), 10.5, cx, top - (prefix ? 48 : 38), INK);
    });

    if (!slice.length) {
      centered(page, regular, 'Nobody has entered this draw yet.', 12, PAGE.width / 2, PAGE.height / 2, MUTED);
    }
  }

  return pdf.save();
}

/** The entry slips of a merchant's physical draw, as a PDF download. */
export async function entrySlipsPdf(merchantId, campaignId, { accountId = null, now = new Date() } = {}) {
  requireObjectId(campaignId, 'Lucky Draw not found');
  const campaign = await LuckyDrawCampaign.findOne({ _id: campaignId, merchantId }).lean();
  if (!campaign) throw new NotFoundError('Lucky Draw not found');
  if (campaign.drawType !== 'physical') throw new ConflictError('Entry slips are only for physical draws held in the shop');

  const filter = { campaignId: campaign._id, ...DRAWABLE_ENTRY_FILTER };
  const total = await LuckyDrawEntry.countDocuments(filter);
  if (total > MAX_SLIPS) throw new ConflictError(`This draw has more than ${MAX_SLIPS.toLocaleString('en-IN')} entries, which is too many to print as slips`);

  const rows = await LuckyDrawEntry.find(filter).select('customerName entryCode entryNumber').sort({ entryCode: 1, entryNumber: 1 }).lean();
  const entries = rows.map((e) => ({ customerName: e.customerName, entryCode: e.entryCode || `#${e.entryNumber}` }));
  const entriesOpen = now < new Date(campaign.endDate);
  const bytes = await buildSlipsPdf({ title: campaign.name, entries, generatedAt: now, entriesOpen });

  await recordAudit({
    campaignId: campaign._id,
    merchantId: campaign.merchantId,
    action: 'slips_downloaded',
    actorAccountId: accountId,
    details: { slips: entries.length, entriesOpen },
  });

  const slug = campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lucky-draw';
  return { filename: `${slug}-entry-slips.pdf`, bytes, slips: entries.length, entriesOpen };
}
