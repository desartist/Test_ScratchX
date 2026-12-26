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
import { redeemClaimCode } from '@/lib/services/luckyDraw/redemptionService';
import { markWinnerClaimed } from '@/lib/services/luckyDraw/claimService';
import { updateWinnerWorkflow } from '@/lib/services/luckyDraw/winnerWorkflowService';
import { ConflictError, NotFoundError, TooManyRequestsError, ValidationError } from '@/lib/errors';
import { createCampaign, createOpenDraw, createEntry, nextPhone, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawWinner.init()]));
beforeEach(() => sendSms.mockClear());

const PHONE_A = 'device-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PHONE_B = 'device-bbbbbbbbbbbbbbbbbbbbbbbbbbbb';
let codeSeq = 900000;

/** A physical draw with one winner picked from a slip and messaged; returns the token from the SMS. */
async function messagedWinner() {
  const campaign = await createCampaign({
    drawType: 'physical',
    name: 'Festive Draw',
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
  const entry = await createEntry(campaign, draw, { customerPhone: phone, customerName: 'Meera Nair', entryCode: `SX-2K26-${codeSeq}` });
  await createEntry(campaign, draw, { customerPhone: nextPhone(), entryCode: `SX-2K26-${codeSeq + 50000}` });
  const merchantId = String(campaign.merchantId);
  const { winner } = await pickWinner(merchantId, String(draw._id), entry.entryCode);
  await sendPickNow(merchantId, String(draw._id), String(winner._id));
  const body = sendSms.mock.calls.at(-1)[1];
  const token = body.match(/\/lucky-draw\/win\/([A-Za-z0-9_-]+)/)?.[1];
  return { campaign, draw, merchantId, winnerId: String(winner._id), token, phone, body };
}

const account = (merchantId) => ({ _id: merchantId, role: 'Merchant' });

describe('winner prize link', () => {
  it('is sent in the winner message; only its hash is stored', async () => {
    const { winnerId, token, body } = await messagedWinner();
    expect(token).toBeTruthy();
    expect(body).toContain('Congratulations Meera!');
    expect(body).toContain('Second Prize');
    const saved = await LuckyDrawWinner.findById(winnerId).lean();
    expect(saved.status).toBe('notified');
    expect(saved.claimLinkHash).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.claimLinkHash).not.toContain(token);
  });

  it('asks for the last 4 digits first and shows nothing personal before that', async () => {
    const { token } = await messagedWinner();
    const view = await openWinnerLink({ token, deviceId: PHONE_A });
    expect(view).toMatchObject({ verified: false, lockedElsewhere: false, campaignName: 'Festive Draw' });
    expect(view.customerName).toBeUndefined();
    expect(view.prize).toBeUndefined();
    await expect(openWinnerLink({ token: 'not-a-real-token' })).rejects.toThrow(NotFoundError);
    await expect(openWinnerLink({ token: 'A'.repeat(43) })).rejects.toThrow(NotFoundError);
  });

  it('locks to the first phone that confirms the digits', async () => {
    const { token, phone } = await messagedWinner();
    await expect(verifyWinnerLink({ token, last4: '0000', deviceId: PHONE_A })).rejects.toThrow('4 tries left');

    const card = await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    expect(card).toMatchObject({ verified: true, state: 'won', customerName: 'Meera Nair', claimCode: null });
    expect(card.prize).toMatchObject({ rank: 2, label: 'Second Prize', description: 'Gold coin', value: 5000 });
    expect(card.maskedPhone).toBe(`XXXXXX${phone.slice(-4)}`);

    expect((await openWinnerLink({ token, deviceId: PHONE_A })).verified).toBe(true);
    expect((await openWinnerLink({ token, deviceId: PHONE_B })).lockedElsewhere).toBe(true);
    const other = verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_B });
    await expect(other).rejects.toThrow('already open on another phone');
    await expect(verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_B })).rejects.toMatchObject({ code: 'LOCKED_ELSEWHERE' });
  });

  it('locks for 30 minutes after 5 wrong tries', async () => {
    const { token, phone } = await messagedWinner();
    for (let i = 0; i < 4; i += 1) await expect(verifyWinnerLink({ token, last4: '0000', deviceId: PHONE_A })).rejects.toThrow(ValidationError);
    await expect(verifyWinnerLink({ token, last4: '0000', deviceId: PHONE_A })).rejects.toThrow(TooManyRequestsError);
    await expect(verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A })).rejects.toThrow(TooManyRequestsError);
    const later = new Date(Date.now() + 31 * 60 * 1000);
    expect((await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A, now: later })).verified).toBe(true);
  });

  it('claims only with the terms accepted, on the confirmed phone; claiming again shows the same card', async () => {
    const { token, phone, winnerId } = await messagedWinner();
    await expect(claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true })).rejects.toThrow('Confirm your mobile number first');
    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    await expect(claimWinnerPrize({ token, deviceId: PHONE_B, acceptTerms: true })).rejects.toThrow(ConflictError);
    await expect(claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: false })).rejects.toThrow('accept the terms');

    const claimed = await claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true });
    expect(claimed.state).toBe('claimed');
    expect(claimed.claimCode).toMatch(/^SX-2K\d{2}-\d{6}$/);
    const saved = await LuckyDrawWinner.findById(winnerId).lean();
    expect(saved).toMatchObject({ status: 'claimed', workflowStatus: 'confirmed' });
    expect(saved.termsAcceptedAt).toBeTruthy();
    expect(await LuckyDrawAuditLog.countDocuments({ targetId: saved._id, action: 'winner_claimed' })).toBe(1);

    const again = await claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true });
    expect(again.claimCode).toBe(claimed.claimCode);
  });

  it('cannot be claimed once expired', async () => {
    const { token, phone } = await messagedWinner();
    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    const late = new Date(Date.now() + 31 * DAY);
    await expect(claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true, now: late })).rejects.toThrow('time to claim this prize is over');
    expect((await openWinnerLink({ token, deviceId: PHONE_A, now: late })).state).toBe('expired');
  });
});

describe('hand-over needs the customer to claim first', () => {
  it('refuses redeeming the claim code, Mark claimed and Prize delivered until the customer claims', async () => {
    const { token, phone, winnerId, merchantId } = await messagedWinner();
    const { claimCode } = await LuckyDrawWinner.findById(winnerId).lean();

    await expect(redeemClaimCode({ claimCode, account: account(merchantId) })).rejects.toThrow("hasn't claimed this prize yet");
    await expect(markWinnerClaimed(merchantId, winnerId, { account: account(merchantId) })).rejects.toThrow("hasn't claimed this prize yet");
    await expect(updateWinnerWorkflow(merchantId, winnerId, { status: 'prize_delivered', account: account(merchantId) })).rejects.toThrow("hasn't claimed this prize yet");

    await verifyWinnerLink({ token, last4: phone.slice(-4), deviceId: PHONE_A });
    await claimWinnerPrize({ token, deviceId: PHONE_A, acceptTerms: true });
    const redeemed = await redeemClaimCode({ claimCode, account: account(merchantId) });
    expect(redeemed.status).toBe('redeemed');
    expect((await openWinnerLink({ token, deviceId: PHONE_A })).state).toBe('collected');
  });
});
