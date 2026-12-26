jest.mock('@/lib/subscriptionAccessGuard', () => ({ checkPlanAccess: jest.fn() }));
jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawAuditLog from '@/models/luckyDrawAuditLogModel';
import { sendSms } from '@/lib/services/luckyDraw/notifier';
import { pickWinner, sendPickNow } from '@/lib/services/luckyDraw/pickService';
import { claimWinnerPrize, openWinnerLink, verifyWinnerLink } from '@/lib/services/luckyDraw/winnerClaimService';
import { resendWinnerLink, resetWinnerPhoneLock } from '@/lib/services/luckyDraw/winnerFollowUpService';
import { markWinnerClaimed } from '@/lib/services/luckyDraw/claimService';
import { getCampaignDetail } from '@/lib/services/luckyDraw/campaignService';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { createCampaign, createOpenDraw, createEntry, nextPhone, newId, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawWinner.init()]));
beforeEach(() => sendSms.mockClear());

const PHONE_A = 'device-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PHONE_B = 'device-bbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const tokenFrom = (body) => body.match(/\/lucky-draw\/win\/([A-Za-z0-9_-]+)/)?.[1];
const later = (ms) => new Date(Date.now() + ms);
let codeSeq = 950000;

async function messagedWinner() {
  const campaign = await createCampaign({
    drawType: 'physical',
    prizeTiers: [
      { rank: 1, prizeDescription: 'Smart TV', prizeValue: 20000, quantity: 1 },
      { rank: 2, prizeDescription: 'Gold coin', prizeValue: 5000, quantity: 1 },
    ],
    startDate: new Date(Date.now() - 5 * DAY),
    endDate: new Date(Date.now() - 1000),
  });
  const draw = await createOpenDraw(campaign);
  codeSeq += 1;
  const phone = nextPhone();
  const entry = await createEntry(campaign, draw, { customerPhone: phone, customerName: 'Arjun Rao', entryCode: `SX-2K26-${codeSeq}` });
  await createEntry(campaign, draw, { customerPhone: nextPhone(), entryCode: `SX-2K26-${codeSeq + 20000}` });
  const merchantId = String(campaign.merchantId);
  const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
  await sendPickNow(merchantId, String(draw._id), String(winner._id));
  return { campaign, merchantId, winnerId: String(winner._id), phone, token: tokenFrom(sendSms.mock.calls.at(-1)[1]), account: { _id: campaign.merchantId, role: 'Merchant' } };
}

describe('resending the prize link', () => {
  it('sends a fresh link, the old one stops working, and not twice within a minute', async () => {
    const { merchantId, winnerId, token, account } = await messagedWinner();
    sendSms.mockClear();
    await expect(resendWinnerLink(merchantId, winnerId, { account })).rejects.toThrow('Wait a minute');

    await resendWinnerLink(merchantId, winnerId, { account, now: later(61 * 1000) });
    expect(sendSms).toHaveBeenCalledTimes(1);
    const fresh = tokenFrom(sendSms.mock.calls[0][1]);
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(token);
    await expect(openWinnerLink({ token })).rejects.toThrow(NotFoundError);
    expect((await openWinnerLink({ token: fresh })).verified).toBe(false);
    expect(await LuckyDrawAuditLog.countDocuments({ targetId: winnerId, action: 'winner_link_resent' })).toBe(1);
  });

  it('retries a first message that failed', async () => {
    const campaign = await createCampaign({ drawType: 'physical', startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - 1000) });
    const draw = await createOpenDraw(campaign);
    const entry = await createEntry(campaign, draw, { customerPhone: nextPhone(), entryCode: 'SX-2K26-970001' });
    const merchantId = String(campaign.merchantId);
    const account = { _id: campaign.merchantId, role: 'Merchant' };
    const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
    // The provider is down for the first sends (the pick screen retries straight away too).
    sendSms.mockRejectedValue(new Error('provider down'));
    await sendPickNow(merchantId, String(draw._id), String(winner._id));
    expect((await LuckyDrawWinner.findById(winner._id)).status).toBe('pending');
    await expect(resendWinnerLink(merchantId, String(winner._id), { account })).rejects.toThrow("Couldn't send the message");
    sendSms.mockResolvedValue({ success: true });

    const after = await resendWinnerLink(merchantId, String(winner._id), { account });
    expect(after.status).toBe('notified');
    expect(after.claimLinkHash).toBeTruthy();
  });

  it('is refused for other merchants, handed-over prizes and draws not picked from slips', async () => {
    const { merchantId, winnerId, token, phone, account } = await messagedWinner();
    await expect(resendWinnerLink(String(newId()), winnerId, { account })).rejects.toThrow(NotFoundError);
    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    await claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true });
    await markWinnerClaimed(merchantId, winnerId, { account });
    await expect(resendWinnerLink(merchantId, winnerId, { account, now: later(61 * 1000) })).rejects.toThrow('already handed over');

    await LuckyDrawWinner.updateOne({ _id: winnerId }, { $unset: { slotIndex: 1 }, $set: { status: 'notified' } });
    await expect(resendWinnerLink(merchantId, winnerId, { account })).rejects.toThrow('Only winners picked from slips');
  });
});

describe('resetting the phone lock', () => {
  it('lets the winner open the link on another phone', async () => {
    const { merchantId, winnerId, token, phone, account } = await messagedWinner();
    await expect(resetWinnerPhoneLock(merchantId, winnerId, { account })).rejects.toThrow('not locked to a phone yet');
    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    await expect(verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_B })).rejects.toThrow(ConflictError);

    await resetWinnerPhoneLock(merchantId, winnerId, { account });
    expect((await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_B })).verified).toBe(true);
    expect((await openWinnerLink({ token, deviceId: PHONE_A })).lockedElsewhere).toBe(true);
    expect(await LuckyDrawAuditLog.countDocuments({ targetId: winnerId, action: 'winner_link_reset' })).toBe(1);
  });
});

describe('Winners tab data', () => {
  it('says whether the link went out and the phone is locked, without the hashes', async () => {
    const { campaign, merchantId, winnerId, token, phone } = await messagedWinner();
    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    const { winners } = await getCampaignDetail(merchantId, String(campaign._id));
    const w = winners.find((x) => String(x._id) === winnerId);
    expect(w).toMatchObject({ needsCustomerClaim: true, linkSent: true, phoneLocked: true });
    expect(w.claimLinkHash).toBeUndefined();
    expect(w.claimDeviceHash).toBeUndefined();
  });
});
