/**
 * Ticket emails that failed: tried again by the cron, at most 3 times, never once the draw has started;
 * and what the owner sees about them.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendEmail: jest.fn() };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { sendEmail } from '@/lib/services/luckyDraw/notifier';
import { retryTicketEmails, sendTicketEmail } from '@/lib/services/luckyDraw/ticketEmailService';
import { exportEntriesCsv, listEntries } from '@/lib/services/luckyDraw/entryListService';
import { createCampaign, createEntry, createOpenDraw } from '../../helpers/luckyDrawFixtures';

const MIN = 60 * 1000;
const NOW = new Date();
const later = (minutes) => new Date(NOW.getTime() + minutes * MIN);
const failed = { status: 'failed', tries: 1, at: NOW };
const read = (entry) => LuckyDrawEntry.findById(entry._id).lean();

beforeEach(() => {
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
});

let n = 0;
async function setup(entry = {}) {
  const campaign = await createCampaign();
  const draw = await createOpenDraw(campaign);
  const add = (extra = {}) => {
    n += 1;
    return createEntry(campaign, draw, { customerEmail: 'asha@example.com', customerPhone: '9811111111', mobileVerified: true, entryCode: `SX-R-${n}`, ticketEmail: failed, ...entry, ...extra });
  };
  return { campaign, draw, add };
}

it('sends a failed ticket email again after 10 minutes, with everything the first one had', async () => {
  const { campaign, add } = await setup();
  const older = await add({ ticketEmail: { ...failed, status: 'sent' } });
  const entry = await add({ billAmount: 1500 });
  expect(await retryTicketEmails({ now: later(5) })).toEqual({ sent: 0 });
  expect(await retryTicketEmails({ now: later(11) })).toEqual({ sent: 1 });
  expect(sendEmail).toHaveBeenCalledTimes(1);
  const [to, template, data] = sendEmail.mock.calls[0];
  expect([to, template]).toEqual(['asha@example.com', 'luckyDrawEntry']);
  expect(data).toMatchObject({
    campaignName: campaign.name, entryCode: entry.entryCode, customerName: 'Asha Verma', storeName: 'Main Store', storeCity: 'Mumbai',
    billAmount: 1500, totalPrizes: 2, ticketCount: 2, tickets: [entry.entryCode, older.entryCode],
  });
  expect((await read(entry)).ticketEmail).toMatchObject({ status: 'sent', tries: 2 });
  expect(await retryTicketEmails({ now: later(60) })).toEqual({ sent: 0 });
});

it('gives up after 3 tries in all', async () => {
  const { add } = await setup();
  const entry = await add();
  sendEmail.mockResolvedValue({ success: false, error: 'no such mailbox' });
  for (const minutes of [11, 22, 33, 44]) await retryTicketEmails({ now: later(minutes) });
  expect(sendEmail).toHaveBeenCalledTimes(2); // plus the first one, when they entered
  expect((await read(entry)).ticketEmail).toMatchObject({ status: 'failed', tries: 3 });
});

it('two cron runs at the same moment send it once, and a send that stopped half way is picked up', async () => {
  const { add } = await setup();
  await add();
  const stuck = await add({ ticketEmail: { ...failed, status: 'sending' } });
  const results = await Promise.all([retryTicketEmails({ now: later(11) }), retryTicketEmails({ now: later(11) })]);
  expect(results[0].sent + results[1].sent).toBe(2);
  expect(sendEmail).toHaveBeenCalledTimes(2);
  expect((await read(stuck)).ticketEmail.status).toBe('sent');
});

it('never once the draw has started or the campaign is stopped, nor for a disqualified entry', async () => {
  for (const change of [{ status: 'completed' }, { picking: { startedAt: NOW } }, { reveal: { startedAt: NOW } }]) {
    const { draw, add } = await setup();
    await add();
    await LuckyDraw.updateOne({ _id: draw._id }, { $set: change });
  }
  for (const status of ['cancelled', 'suspended']) {
    const { campaign, add } = await setup();
    await add();
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status } });
  }
  const { add } = await setup({ status: 'disqualified' });
  await add();
  expect(await retryTicketEmails({ now: later(11) })).toEqual({ sent: 0 });
  expect(sendEmail).not.toHaveBeenCalled();
});

it('the ticket screen does not wait for a slow mail server, and the outcome is still recorded', async () => {
  const { add } = await setup({ ticketEmail: undefined });
  const entry = await add();
  let finish;
  sendEmail.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const args = { entryId: entry._id, to: entry.customerEmail, verified: true, drawId: entry.drawId, customerPhone: entry.customerPhone, data: {}, maxWaitMs: 300 };
  expect(await sendTicketEmail(args)).toBe(false);
  expect((await read(entry)).ticketEmail.status).toBe('sending');
  finish({ success: true });
  for (let i = 0; i < 50 && (await read(entry)).ticketEmail.status !== 'sent'; i += 1) await new Promise((r) => setTimeout(r, 20));
  expect((await read(entry)).ticketEmail.status).toBe('sent');
});

it("the owner's list and CSV say whether each ticket email went", async () => {
  const { campaign, add } = await setup();
  await add({ ticketEmail: { ...failed, status: 'sent' } });
  await add({ ticketEmail: { ...failed, tries: 3 } });
  await add({ ticketEmail: undefined, customerEmail: null });
  const { entries } = await listEntries(campaign.merchantId, campaign._id);
  expect(entries.map((e) => e.ticketEmail && [e.ticketEmail.status, e.ticketEmail.tries])).toEqual([null, ['failed', 3], ['sent', 1]]);
  const lines = (await exportEntriesCsv(campaign.merchantId, campaign._id)).csv.trim().split('\r\n');
  expect(lines[0]).toMatch(/,Ticket email$/);
  expect(lines.slice(1).map((l) => l.split(',').pop())).toEqual(['Sent', 'Failed', '']);
});
