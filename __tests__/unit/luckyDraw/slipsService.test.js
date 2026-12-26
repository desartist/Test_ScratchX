import zlib from 'zlib';
import { PDFDocument } from 'pdf-lib';
import LuckyDrawAuditLog from '@/models/luckyDrawAuditLogModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import { buildSlipsPdf, entrySlipsPdf, SLIPS_PER_PAGE } from '@/lib/services/luckyDraw/slipsService';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { createCampaign, createOpenDraw, createEntry, nextPhone, newId, DAY } from '../../helpers/luckyDrawFixtures';

// pdf-lib writes text as hex strings of the font's bytes, so text is checked in that form.
const hex = (text) => Buffer.from(text, 'latin1').toString('hex').toUpperCase();
/** The PDF with every compressed stream unpacked, as text. */
function asText(bytes) {
  const raw = Buffer.from(bytes);
  let out = raw.toString('latin1');
  const marker = /stream\r?\n/g;
  let m;
  while ((m = marker.exec(raw.toString('latin1')))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    try {
      out += zlib.inflateSync(raw.subarray(start, end)).toString('latin1');
    } catch {
      // Not a compressed stream.
    }
  }
  return out;
}

let codeSeq = 700000;
async function physicalWith(people, overrides = {}) {
  const campaign = await createCampaign({ drawType: 'physical', name: 'Diwali Bumper Draw', startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - 1000), ...overrides });
  const draw = await createOpenDraw(campaign);
  const entries = [];
  for (let i = 0; i < people; i += 1) {
    codeSeq += 1;
    entries.push(await createEntry(campaign, draw, { customerPhone: nextPhone(), customerName: `Slip Person ${i + 1}`, entryCode: `SX-2K26-${codeSeq}` }));
  }
  return { campaign, draw, entries, merchantId: String(campaign.merchantId) };
}

describe('entry slips PDF', () => {
  it('prints one slip per drawable entry with only the name and entry ID', async () => {
    const { campaign, entries, merchantId } = await physicalWith(SLIPS_PER_PAGE + 2);
    await LuckyDrawEntry.updateOne({ _id: entries[0]._id }, { $set: { status: 'disqualified' } });

    const result = await entrySlipsPdf(merchantId, String(campaign._id));
    expect(result.filename).toBe('diwali-bumper-draw-entry-slips.pdf');
    expect(result.slips).toBe(SLIPS_PER_PAGE + 1);
    expect(result.entriesOpen).toBe(false);

    const text = asText(result.bytes);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(2);
    // Printed as a small "SX-2K26" over the six digits.
    expect(text).toContain(hex('SX-2K26'));
    expect(text).toContain(hex(entries[1].entryCode.slice(-6)));
    expect(text).toContain(hex('Slip Person 2'));
    // Disqualified entries, mobile numbers and bills are never printed.
    expect(text).not.toContain(hex(entries[0].entryCode.slice(-6)));
    expect(text).not.toContain(hex(entries[1].customerPhone));
    expect(await LuckyDrawAuditLog.countDocuments({ campaignId: campaign._id, action: 'slips_downloaded' })).toBe(1);
  });

  it('warns on the PDF while entries are still open', async () => {
    const { campaign, merchantId } = await physicalWith(1, { endDate: new Date(Date.now() + DAY) });
    const result = await entrySlipsPdf(merchantId, String(campaign._id));
    expect(result.entriesOpen).toBe(true);
    expect(asText(result.bytes)).toContain(hex('Entries are still open'));
  });

  it('is only for the owner of a physical draw', async () => {
    const { campaign } = await physicalWith(1);
    await expect(entrySlipsPdf(String(newId()), String(campaign._id))).rejects.toThrow(NotFoundError);
    const digital = await physicalWith(1, { drawType: 'digital' });
    await expect(entrySlipsPdf(digital.merchantId, String(digital.campaign._id))).rejects.toThrow(ConflictError);
  });

  it('copes with names the standard font cannot draw, long names and an empty draw', async () => {
    const bytes = await buildSlipsPdf({
      title: 'दिवाली Draw',
      entries: [
        { customerName: 'अभिषेक', entryCode: 'SX-2K26-111111' },
        { customerName: 'A very long customer name that will never fit on one small slip of paper', entryCode: 'SX-2K26-222222' },
      ],
      generatedAt: new Date('2026-12-26T10:15:00Z'),
    });
    const text = asText(bytes);
    expect(text).toContain(hex('111111'));
    expect(text).toContain(hex('222222'));
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);

    const empty = await buildSlipsPdf({ title: 'Empty', entries: [] });
    expect((await PDFDocument.load(empty)).getPageCount()).toBe(1);
  });
});
