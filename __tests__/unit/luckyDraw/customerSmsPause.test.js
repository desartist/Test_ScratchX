/**
 * Customer SMS is paused (CUSTOMER_SMS_PAUSED in lib/featureFlags.js) until WhatsApp messages are
 * ready: nothing reaches the SMS provider, entry confirmations still email, winners who gave an email
 * are told there, and the others wait unsent and go out once SMS is back on.
 */
jest.mock('@/lib/otpProvider', () => ({ sendTwilio: jest.fn().mockResolvedValue({ success: true }), sendAWSSNS: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('@/lib/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ success: true }) }));

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import otpProvider from '@/lib/otpProvider';
import { sendEmail as sendTemplateEmail } from '@/lib/emailService';
import { sendSms, customerSmsPaused } from '@/lib/services/luckyDraw/notifier';
import { confirmEntry } from '@/lib/services/luckyDraw/entryService';
import { getPickState, pickWinner, sendPickNow } from '@/lib/services/luckyDraw/pickService';
import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { resendWinnerLink } from '@/lib/services/luckyDraw/winnerFollowUpService';
import { openWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';
import { createCampaign, createOpenDraw, createEntry, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawWinner.init()]));
let provider;
let smtp;
let appUrl;
beforeEach(() => {
  delete process.env.CUSTOMER_SMS_ENABLED; // the product default: paused
  provider = process.env.OTP_PROVIDER;
  process.env.OTP_PROVIDER = 'twilio';
  otpProvider.sendTwilio.mockClear();
  smtp = process.env.SMTP_HOST;
  appUrl = process.env.APP_URL;
  process.env.SMTP_HOST = 'smtp.test';
  process.env.APP_URL = 'https://app.example.com';
  sendTemplateEmail.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => {
  process.env.CUSTOMER_SMS_ENABLED = 'true';
  for (const [key, value] of [['OTP_PROVIDER', provider], ['SMTP_HOST', smtp], ['APP_URL', appUrl]]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

it('is paused by default and nothing reaches the SMS provider', async () => {
  expect(customerSmsPaused()).toBe(true);
  await expect(sendSms('9876543210', 'hello')).rejects.toMatchObject({ paused: true });
  expect(otpProvider.sendTwilio).not.toHaveBeenCalled();
});

it('skips the entry confirmation SMS but still sends the email', async () => {
  const campaign = await createCampaign();
  const draw = await createOpenDraw(campaign);
  const result = await confirmEntry({ drawId: draw._id, customerPhone: nextPhone(), customerEmail: 'a@example.com', campaignName: 'X', drawDate: new Date() });
  expect(result).toEqual({ smsSent: false, emailSent: true });
  expect(otpProvider.sendTwilio).not.toHaveBeenCalled();
});

it('keeps winners with no email waiting, unsent and not "failed", and sends once SMS is back on', async () => {
  const campaign = await createCampaign({ drawType: 'physical', startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - 1000) });
  const draw = await createOpenDraw(campaign);
  const entry = await createEntry(campaign, draw, { customerPhone: nextPhone(), entryCode: 'SX-2K26-880001' });
  const merchantId = String(campaign.merchantId);
  const account = { _id: campaign.merchantId, role: 'Merchant' };
  const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
  await sendPickNow(merchantId, String(draw._id), String(winner._id));

  const saved = await LuckyDrawWinner.findById(winner._id).lean();
  expect(saved.status).toBe('pending');
  expect(saved.workflowStatus).toBe('selected');
  expect(saved.claimLinkHash).toBeNull();
  expect((await getPickState(merchantId, String(draw._id))).messagesPaused).toBe(true);
  await expect(resendWinnerLink(merchantId, String(winner._id), { account })).rejects.toThrow('paused');
  expect(otpProvider.sendTwilio).not.toHaveBeenCalled();

  process.env.CUSTOMER_SMS_ENABLED = 'true';
  expect((await notifyPendingWinners({ drawId: draw._id })).sent).toBe(1);
  expect(otpProvider.sendTwilio).toHaveBeenCalledTimes(1);
  expect((await LuckyDrawWinner.findById(winner._id)).status).toBe('notified');
});

/** A physical draw with one winner picked (undo time over), who gave this email. */
async function pickedWinner(customerEmail) {
  const campaign = await createCampaign({ drawType: 'physical', startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - 1000) });
  const draw = await createOpenDraw(campaign);
  const entry = await createEntry(campaign, draw, { customerPhone: nextPhone(), customerEmail, entryCode: `SX-2K26-${String(nextPhone()).slice(-6)}` });
  const merchantId = String(campaign.merchantId);
  const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
  await sendPickNow(merchantId, String(draw._id), String(winner._id));
  return { draw, merchantId, account: { _id: campaign.merchantId, role: 'Merchant' }, id: String(winner._id) };
}
const winnerEmails = () => sendTemplateEmail.mock.calls.filter((c) => c[1] === 'luckyDrawWinner');
const tokenOf = (call) => call[2].claimLink.match(/^https:\/\/app\.example\.com\/lucky-draw\/win\/([\w-]+)$/)[1];

it('emails a winner who gave an email, once, with a prize link that works', async () => {
  const { draw, merchantId, account, id } = await pickedWinner('asha@example.com');
  expect(winnerEmails()).toHaveLength(1);
  expect(winnerEmails()[0][0]).toBe('asha@example.com');
  const saved = await LuckyDrawWinner.findById(id).lean();
  expect(saved).toMatchObject({ status: 'notified', workflowStatus: 'contacted' });
  expect(saved.workflowHistory.at(-1).note).toBe('Winner email sent');
  // The link opens the prize page, which still asks to confirm the winner's own mobile.
  expect(await openWinnerLink({ token: tokenOf(winnerEmails()[0]) })).toMatchObject({ verified: false });

  // Later passes, also once SMS is back on, don't message them again.
  await notifyPendingWinners({ drawId: draw._id });
  process.env.CUSTOMER_SMS_ENABLED = 'true';
  await notifyPendingWinners({ drawId: draw._id });
  delete process.env.CUSTOMER_SMS_ENABLED;
  expect(winnerEmails()).toHaveLength(1);
  expect(otpProvider.sendTwilio).not.toHaveBeenCalled();

  // "Resend link" emails a new link; the old one stops working.
  const later = new Date(Date.now() + 10 * 60 * 1000);
  await resendWinnerLink(merchantId, id, { account, now: later });
  expect(winnerEmails()).toHaveLength(2);
  await expect(openWinnerLink({ token: tokenOf(winnerEmails()[0]) })).rejects.toThrow('not valid');
  expect(await openWinnerLink({ token: tokenOf(winnerEmails()[1]) })).toMatchObject({ verified: false });
});

it('keeps the winner waiting when the email fails, and the next pass sends it', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  sendTemplateEmail.mockResolvedValue({ success: false, error: 'SMTP down' });
  const { draw, id } = await pickedWinner('ravi@example.com');
  expect(await LuckyDrawWinner.findById(id).lean()).toMatchObject({ status: 'pending', workflowStatus: 'contact_pending', claimLinkHash: null });

  sendTemplateEmail.mockResolvedValue({ success: true });
  expect((await notifyPendingWinners({ drawId: draw._id })).sent).toBe(1);
  expect(await LuckyDrawWinner.findById(id).lean()).toMatchObject({ status: 'notified', workflowStatus: 'contacted' });
  errors.mockRestore();
});
