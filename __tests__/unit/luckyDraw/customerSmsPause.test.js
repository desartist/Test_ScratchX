/**
 * Customer SMS is paused (CUSTOMER_SMS_PAUSED in lib/featureFlags.js) until WhatsApp messages are
 * ready: nothing reaches the SMS provider, entry confirmations still email, winners wait unsent and
 * go out once SMS is back on.
 */
jest.mock('@/lib/otpProvider', () => ({ sendTwilio: jest.fn().mockResolvedValue({ success: true }), sendAWSSNS: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('@/lib/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ success: true }) }));

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import otpProvider from '@/lib/otpProvider';
import { sendSms, customerSmsPaused } from '@/lib/services/luckyDraw/notifier';
import { confirmEntry } from '@/lib/services/luckyDraw/entryService';
import { getPickState, pickWinner, sendPickNow } from '@/lib/services/luckyDraw/pickService';
import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { resendWinnerLink } from '@/lib/services/luckyDraw/winnerFollowUpService';
import { createCampaign, createOpenDraw, createEntry, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawWinner.init()]));
let provider;
beforeEach(() => {
  delete process.env.CUSTOMER_SMS_ENABLED; // the product default: paused
  provider = process.env.OTP_PROVIDER;
  process.env.OTP_PROVIDER = 'twilio';
  otpProvider.sendTwilio.mockClear();
});
afterEach(() => {
  process.env.CUSTOMER_SMS_ENABLED = 'true';
  process.env.OTP_PROVIDER = provider;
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

it('keeps winners waiting, unsent and not "failed", and sends once SMS is back on', async () => {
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
