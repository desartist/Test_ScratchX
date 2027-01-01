/**
 * After a draw: the email to customers who did not win (resultEmailService), the claim link for every
 * winner, and the ticket link that opens a ticket on any device.
 */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_EMAIL_OTP_REQUIRED: true, CUSTOMER_SMS_PAUSED: true }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendEmail: jest.fn() };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { sendEmail } from '@/lib/services/luckyDraw/notifier';
import { sendResultEmails } from '@/lib/services/luckyDraw/resultEmailService';
import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { resendWinnerLink } from '@/lib/services/luckyDraw/winnerFollowUpService';
import { claimWinnerPrize, openWinnerLink, verifyWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';
import { redeemClaimCode } from '@/lib/services/luckyDraw/redemptionService';
import { ticketUrl } from '@/lib/luckyDraw/ticketLink';
import { GET as readDraw } from '@/app/api/customer/lucky-draw/campaigns/[id]/route';
import { createCampaign, createEntry, createOpenDraw, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';

const NOW = new Date();
const MIN = 60 * 1000;
let sms;
let appUrl;
beforeEach(() => {
  sms = process.env.CUSTOMER_SMS_ENABLED;
  appUrl = process.env.APP_URL;
  delete process.env.CUSTOMER_SMS_ENABLED; // the product default: paused
  process.env.APP_URL = 'https://app.example.com';
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
});
afterEach(() => {
  process.env.CUSTOMER_SMS_ENABLED = sms;
  if (appUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = appUrl;
});

let n = 0;
/** A finished draw: one winner, and the other entries given. */
async function finished({ reveal = { revealedCount: 2, startedAt: NOW, completedAt: NOW }, status = 'completed', campaign: extra = {}, winner = {}, entries = [{}] } = {}) {
  const campaign = await createCampaign({ status: 'ended', ...extra });
  const draw = await createOpenDraw(campaign, { status, reveal, winnerCount: 1, drawDate: NOW });
  const add = (e) => createEntry(campaign, draw, { customerEmail: `c${(n += 1)}@example.com`, entryCode: `SX-N-${n}`, status: 'non_winner', ...e });
  const won = await add({ status: 'winner', customerEmail: 'winner@example.com', customerPhone: nextPhone() });
  const doc = await LuckyDrawWinner.create({
    drawId: draw._id, campaignId: campaign._id, merchantId: campaign.merchantId, rank: 1, entryId: won._id, customerName: won.customerName,
    customerPhone: won.customerPhone, customerEmail: won.customerEmail, prizeDescription: 'Smart TV', claimCode: `CODE${String(1000 + n)}`, entryCode: won.entryCode,
    storeId: won.storeId, storeName: 'Main Store', expiresAt: new Date(NOW.getTime() + 30 * DAY), ...winner,
  });
  const others = [];
  for (const e of entries) others.push(await add(e));
  return { campaign, draw, won, winner: doc, others };
}
const to = (template) => sendEmail.mock.calls.filter((c) => c[1] === template).map((c) => c[0]).sort();

it('emails everyone who did not win, once each, however many tickets they had', async () => {
  const phone = nextPhone();
  const { campaign, won, others } = await finished({
    entries: [{}, { customerPhone: phone, customerEmail: 'two@example.com' }, { customerPhone: phone, customerEmail: 'two@example.com' }, { customerEmail: null }, { status: 'disqualified' }],
  });
  // The winner's other, losing ticket, and someone sharing the winner's inbox.
  await createEntry(campaign, { _id: others[0].drawId }, { customerPhone: won.customerPhone, customerEmail: 'other@example.com', status: 'non_winner' });
  await createEntry(campaign, { _id: others[0].drawId }, { customerEmail: 'winner@example.com', status: 'non_winner' });

  expect(await sendResultEmails({ now: NOW })).toEqual({ sent: 2 });
  expect(await sendResultEmails({ now: new Date(NOW.getTime() + 60 * MIN) })).toEqual({ sent: 0 });
  expect(to('luckyDrawNonWinner')).toEqual([others[0].customerEmail, 'two@example.com'].sort());
  expect(sendEmail.mock.calls[0][2]).toMatchObject({ campaignName: campaign.name, customerName: 'Asha Verma', storeName: 'Main Store' });
});

it('waits until every prize is public, and never writes about old, unfinished or stopped draws', async () => {
  await finished({ reveal: { revealedCount: 1, startedAt: NOW } }); // live reveal still going
  await finished({ winner: { hiddenUntilReveal: true } });
  await finished({ status: 'scheduled' });
  await finished({ reveal: { revealedCount: 2, startedAt: NOW, completedAt: new Date(NOW.getTime() - 3 * DAY) } });
  await finished({ campaign: { status: 'suspended' } });
  expect(await sendResultEmails({ now: NOW })).toEqual({ sent: 0 });
  expect(sendEmail).not.toHaveBeenCalled();
});

it('every winner gets a claim link by email, also in random draws, and can claim with it', async () => {
  const { campaign, winner, won } = await finished();
  expect((await notifyPendingWinners({ now: NOW })).sent).toBe(1);
  const mail = sendEmail.mock.calls.find((c) => c[1] === 'luckyDrawWinner');
  expect(mail[0]).toBe('winner@example.com');
  const token = mail[2].claimLink.split('/win/')[1];
  expect(await openWinnerLink({ token })).toMatchObject({ verified: false });
  const deviceId = 'a'.repeat(32);
  await verifyWinnerLink({ token, last4: won.customerPhone.slice(-4), deviceId });
  expect(await claimWinnerPrize({ token, deviceId, acceptTerms: true })).toMatchObject({ state: 'claimed', claimCode: winner.claimCode });
  const account = { _id: campaign.merchantId, role: 'Merchant' };
  expect((await redeemClaimCode({ claimCode: winner.claimCode, account })).status).toBe('redeemed');
});

it('a random-draw winner can still collect without claiming online, and the store can resend the link', async () => {
  const { campaign, winner } = await finished();
  await notifyPendingWinners({ now: NOW });
  const account = { _id: campaign.merchantId, role: 'Merchant' };
  await resendWinnerLink(String(campaign.merchantId), String(winner._id), { account, now: new Date(NOW.getTime() + 10 * MIN) });
  expect(to('luckyDrawWinner')).toHaveLength(2);
  expect((await redeemClaimCode({ claimCode: winner.claimCode, account })).status).toBe('redeemed');
});

it('without APP_URL the winner email falls back to the claim code', async () => {
  delete process.env.APP_URL;
  const client = process.env.NEXT_PUBLIC_CLIENT_URL;
  delete process.env.NEXT_PUBLIC_CLIENT_URL;
  const { winner } = await finished();
  expect((await notifyPendingWinners({ now: NOW })).sent).toBe(1);
  expect(sendEmail.mock.calls[0][2]).toMatchObject({ claimLink: null, claimCode: winner.claimCode });
  if (client !== undefined) process.env.NEXT_PUBLIC_CLIENT_URL = client;
});

it('the ticket link shows that one ticket on any device, and nothing for a changed or foreign link', async () => {
  const campaign = await createCampaign();
  const draw = await createOpenDraw(campaign);
  const entry = await createEntry(campaign, draw, { entryCode: 'SX-LINK-1', customerPhone: '9812345678', customerEmail: 'asha@example.com' });
  const other = await createCampaign();
  const open = async (id, ticket) =>
    (await (await readDraw(new Request(`http://localhost/x?ticket=${encodeURIComponent(ticket)}`), { params: Promise.resolve({ id: String(id) }) })).json()).data;
  const ticket = new URL(ticketUrl({ campaignId: campaign._id, entryId: entry._id })).searchParams.get('ticket');

  const page = await open(campaign._id, ticket);
  expect(page.myEntry).toMatchObject({ entryCode: 'SX-LINK-1', customerName: 'Asha Verma', storeName: 'Main Store', totalEntries: 1 });
  expect(page.rememberedCustomer).toBeNull();
  expect(JSON.stringify(page)).not.toMatch(/9812345678|asha@example/);
  expect((await open(campaign._id, `${ticket}x`)).myEntry).toBeNull();
  expect((await open(other._id, ticket)).myEntry).toBeNull();
  await LuckyDraw.deleteMany({});
  await LuckyDrawCampaign.deleteMany({});
});
