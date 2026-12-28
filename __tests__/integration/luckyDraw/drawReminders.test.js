/**
 * The reminder email the day before a draw (drawReminderService): when it goes, to whom, and only once.
 */
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendEmail: jest.fn() };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import EmailLog from '@/models/emailLogModel';
import { sendEmail } from '@/lib/services/luckyDraw/notifier';
import { reminderOpensAt } from '@/lib/luckyDraw/display';
import { ticketEntryId } from '@/lib/luckyDraw/ticketLink';
import { sendDrawReminders } from '@/lib/services/luckyDraw/drawReminderService';
import { createCampaign, createEntry, createOpenDraw, DAY } from '../../helpers/luckyDrawFixtures';

const ist = (value) => new Date(`${value}+05:30`);
const DRAW = ist('2027-03-10T18:00:00');
const BEFORE = ist('2027-03-09T10:05:00');
const run = (now = BEFORE, extra = {}) => sendDrawReminders({ now, ...extra });
const mails = () => sendEmail.mock.calls.map(([to, template, data]) => ({ to, template, data }));

beforeEach(() => {
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
});

async function setup({ campaign = {}, draw = {}, entries = [{}] } = {}) {
  const c = await createCampaign({ endDate: DRAW, ...campaign });
  const d = await createOpenDraw(c, { drawDate: DRAW, ...draw });
  const made = [];
  for (const [i, e] of entries.entries()) {
    const entry = await createEntry(c, d, { customerEmail: `c${i}@example.com`, entryCode: `SX-T${String(c._id).slice(-6)}-${i}`, ...e });
    // Raw, so the fixed test dates win over the automatic timestamps.
    await LuckyDrawEntry.collection.updateOne({ _id: entry._id }, { $set: { createdAt: e.createdAt || ist('2027-03-01T12:00:00') } });
    made.push(entry);
  }
  return { campaign: c, draw: d, entries: made };
}

it('opens at 10:00 India time the day before, whatever the draw time', () => {
  for (const at of ['2027-03-10T00:15:00', '2027-03-10T18:00:00', '2027-03-10T23:59:00']) {
    expect(reminderOpensAt(ist(at))).toEqual(ist('2027-03-09T10:00:00'));
  }
});

it('emails each customer once, the day before, with their ticket and its link', async () => {
  process.env.APP_URL = 'https://app.example.com';
  const { entries } = await setup({ entries: [{}, {}, { customerEmail: null }] });
  expect(await run(ist('2027-03-08T12:00:00'))).toEqual({ sent: 0 }); // two days before
  expect(await run(ist('2027-03-09T09:55:00'))).toEqual({ sent: 0 }); // too early in the morning
  expect(await run()).toEqual({ sent: 2 });
  expect(await run(new Date(BEFORE.getTime() + 5 * 60000))).toEqual({ sent: 0 });
  expect(await run(ist('2027-03-10T10:05:00'))).toEqual({ sent: 0 });
  expect(mails().map((m) => m.to).sort()).toEqual(['c0@example.com', 'c1@example.com']);
  expect(mails()[0]).toMatchObject({
    template: 'luckyDrawReminder',
    data: { campaignName: 'Diwali Lucky Draw', customerName: 'Asha Verma', storeName: 'Main Store', moreEntries: 0 },
  });
  const { data } = mails().find((m) => m.to === 'c0@example.com');
  expect(data.entryCodes).toEqual([entries[0].entryCode]);
  const link = new URL(data.ticketUrl);
  expect(link.pathname).toBe(`/lucky-draw/${data.campaignId}`);
  expect(ticketEntryId(link.searchParams.get('ticket'), data.campaignId)).toBe(String(entries[0]._id));
});

it('one email with all the tickets of a customer who entered several bills', async () => {
  const mine = { customerPhone: '9811111111' };
  const { entries } = await setup({
    entries: [
      { ...mine, customerEmail: 'old@example.com', createdAt: ist('2027-03-01T10:00:00') },
      { ...mine, customerEmail: 'new@example.com', createdAt: ist('2027-03-02T10:00:00') },
      { ...mine, customerEmail: null, createdAt: ist('2027-03-03T10:00:00') },
      { ...mine, customerEmail: 'new@example.com', status: 'disqualified', createdAt: ist('2027-03-04T10:00:00') },
    ],
  });
  expect(await run()).toEqual({ sent: 1 });
  expect(mails()[0].to).toBe('new@example.com');
  expect(mails()[0].data.entryCodes).toEqual([entries[2].entryCode, entries[1].entryCode, entries[0].entryCode]);
});

it('two cron runs at the same moment send it once', async () => {
  await setup({ entries: [{}, {}, {}] });
  const results = await Promise.all([run(), run()]);
  expect(results[0].sent + results[1].sent).toBe(3);
  expect(sendEmail).toHaveBeenCalledTimes(3);
});

it('not at night, not after the draw date, and not to someone who has just entered', async () => {
  await setup({ entries: [{}, { createdAt: ist('2027-03-09T11:00:00') }] });
  expect(await run(ist('2027-03-09T21:30:00'))).toEqual({ sent: 0 });
  expect(await run(ist('2027-03-10T18:30:00'))).toEqual({ sent: 0 });
  expect(await run(ist('2027-03-09T12:00:00'))).toEqual({ sent: 1 });
  expect(mails()[0].to).toBe('c0@example.com');
});

it('still goes on the draw day when the cron missed the day before', async () => {
  await setup();
  expect(await run(ist('2027-03-10T10:05:00'))).toEqual({ sent: 1 });
});

it('not for draws that are cancelled, suspended, finished or already being drawn', async () => {
  await setup({ campaign: { status: 'cancelled' } });
  await setup({ campaign: { status: 'suspended' } });
  await setup({ draw: { status: 'completed' } });
  await setup({ draw: { picking: { startedAt: ist('2027-03-09T10:00:00') } } });
  await setup({ draw: { reveal: { startedAt: ist('2027-03-09T10:00:00') } } });
  expect(await run()).toEqual({ sent: 0 });
  expect(await LuckyDrawCampaign.countDocuments()).toBe(5);
});

it('a draw that moves gets a new reminder before its new date', async () => {
  const { draw } = await setup();
  expect(await run()).toEqual({ sent: 1 });
  await LuckyDraw.updateOne({ _id: draw._id }, { $set: { drawDate: new Date(DRAW.getTime() + 5 * DAY) } });
  expect(await run(new Date(BEFORE.getTime() + 60000))).toEqual({ sent: 0 });
  expect(await run(new Date(BEFORE.getTime() + 5 * DAY))).toEqual({ sent: 1 });
});

it('a failed email is tried again later, at most 3 times', async () => {
  await setup({ entries: [{ customerPhone: '9822222222' }, { customerPhone: '9822222222' }] });
  sendEmail.mockResolvedValue({ success: false, error: 'mailbox full' });
  const later = (minutes) => new Date(BEFORE.getTime() + minutes * 60000);
  expect(await run()).toEqual({ sent: 0 });
  await run(later(5)); // too soon
  expect(sendEmail).toHaveBeenCalledTimes(1);
  await run(later(20));
  await run(later(40));
  await run(later(60));
  expect(sendEmail).toHaveBeenCalledTimes(3);
});

it('sends at most `limit` customers a run and carries on in the next', async () => {
  await setup({ entries: [{}, {}, {}] });
  expect(await run(BEFORE, { limit: 2 })).toEqual({ sent: 2 });
  expect(await run(BEFORE, { limit: 2 })).toEqual({ sent: 1 });
});

it('the email log accepts these emails (a refused log would look like a failed email and send it again)', () => {
  expect(EmailLog.schema.path('templateName').enumValues).toEqual(expect.arrayContaining(['luckyDrawEntry', 'luckyDrawReminder', 'luckyDrawWinner', 'luckyDrawNonWinner']));
});
