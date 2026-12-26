jest.mock('@/lib/services/luckyDraw/notifier', () => {
  const actual = jest.requireActual('@/lib/services/luckyDraw/notifier');
  return { ...actual, sendSms: jest.fn().mockResolvedValue({ success: true }) };
});

import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import LuckyDrawAuditLog from '@/models/luckyDrawAuditLogModel';
import { sendSms } from '@/lib/services/luckyDraw/notifier';
import {
  finishPicking,
  getPickState,
  lookupSlip,
  pickPlan,
  pickWinner,
  sendPickNow,
  settleAllPicking,
  undoPick,
} from '@/lib/services/luckyDraw/pickService';
import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { createCampaign, createOpenDraw, createEntry, nextPhone, newId, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => Promise.all([LuckyDraw.init(), LuckyDrawWinner.init()]));
beforeEach(() => sendSms.mockClear());

const prizes = [
  { rank: 1, prizeDescription: 'Smart TV', prizeValue: 20000, quantity: 1 },
  { rank: 2, prizeDescription: 'Gold coin', prizeValue: 5000, quantity: 2 },
  { rank: 3, prizeDescription: 'Voucher', prizeValue: 500, quantity: 3 },
];

let codeSeq = 600000;
const later = (ms) => new Date(Date.now() + ms);

async function closedPhysical({ people = 8, drawType = 'physical', prizeTiers = prizes } = {}) {
  const campaign = await createCampaign({ drawType, prizeTiers, startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() - 1000) });
  const draw = await createOpenDraw(campaign);
  const entries = [];
  for (let i = 0; i < people; i += 1) {
    codeSeq += 1;
    entries.push(await createEntry(campaign, draw, { customerPhone: nextPhone(), customerName: `Customer ${i + 1}`, entryCode: `SX-2K26-${codeSeq}` }));
  }
  return { campaign, draw, entries, merchantId: String(campaign.merchantId), drawId: String(draw._id) };
}

describe('pickPlan', () => {
  it('fills the smallest prize first and the grand prize last', () => {
    expect(pickPlan(prizes, 10)).toEqual([3, 3, 3, 2, 2, 1]);
  });

  it('with fewer customers than prizes, gives only the top prizes (the grand prize always)', () => {
    expect(pickPlan(prizes, 4)).toEqual([3, 2, 2, 1]);
    expect(pickPlan(prizes, 1)).toEqual([1]);
    expect(pickPlan(prizes, 0)).toEqual([]);
  });
});

describe('picking winners one at a time', () => {
  it('gives prizes smallest first, waits out the undo window, then completes the draw and messages everyone', async () => {
    const { campaign, entries, merchantId, drawId } = await closedPhysical();

    const first = await getPickState(merchantId, drawId);
    expect(first).toMatchObject({ completed: false, filled: 0, totalSlots: 6, customerCount: 8, entryCount: 8 });
    expect(first.prizes.map((p) => p.rank)).toEqual([3, 2, 1]);
    expect(first.next).toMatchObject({ rank: 3, prizeDescription: 'Voucher', total: 3, left: 3 });

    const ranks = [];
    for (let i = 0; i < 6; i += 1) {
      const { winner, state } = await pickWinner(merchantId, drawId, entries[i].entryCode);
      ranks.push(winner.rank);
      expect(state.filled).toBe(i + 1);
      expect(winner.undoUntil).toBeTruthy();
    }
    expect(ranks).toEqual([3, 3, 3, 2, 2, 1]);
    // Nobody is messaged while their pick can still be undone.
    expect(sendSms).not.toHaveBeenCalled();
    // The cron leaves them alone too.
    expect((await notifyPendingWinners()).sent).toBe(0);

    const full = await getPickState(merchantId, drawId);
    expect(full.next).toBeNull();
    expect(full.canFinish).toBe(true);
    expect(full.completed).toBe(false);

    // Once the undo time is over the draw settles itself.
    const settled = await getPickState(merchantId, drawId, { now: later(61 * 1000) });
    expect(settled.completed).toBe(true);
    expect(sendSms).toHaveBeenCalledTimes(6);

    const draw = await LuckyDraw.findById(drawId).lean();
    expect(draw).toMatchObject({ status: 'completed', winnerCount: 6, entryCount: 8 });
    expect(draw.triggeredBy.source).toBe('picked');
    expect(draw.audit.prizeAllocation.map((a) => [a.rank, a.awarded])).toEqual([[1, 1], [2, 2], [3, 3]]);
    expect((await LuckyDrawCampaign.findById(campaign._id)).status).toBe('ended');
    expect(await LuckyDrawEntry.countDocuments({ drawId, status: 'winner' })).toBe(6);
    expect(await LuckyDrawEntry.countDocuments({ drawId, status: 'non_winner' })).toBe(2);
    expect(await LuckyDrawAuditLog.countDocuments({ drawId, action: 'winner_picked' })).toBe(6);
  });

  it('finds a slip by its last six digits or by the full ID typed loosely', async () => {
    const { entries, merchantId, drawId } = await closedPhysical({ people: 3 });
    const digits = entries[1].entryCode.slice(-6);

    expect((await lookupSlip(merchantId, drawId, digits)).entry.customerName).toBe('Customer 2');
    const loose = entries[2].entryCode.toLowerCase().replace(/-/g, ' ');
    const found = await lookupSlip(merchantId, drawId, loose);
    expect(found.entry).toMatchObject({ customerName: 'Customer 3', entryCode: entries[2].entryCode, billAmount: 1200 });
    expect(found.entry.maskedPhone).toMatch(/^\d{2}•••••\d{3}$/);
    expect(found.entry.customerPhone).toBeUndefined();
    expect(found.blocked).toBeNull();

    await expect(lookupSlip(merchantId, drawId, 'SX-2K26-000001')).rejects.toThrow(NotFoundError);
    // Older entries have no SX ID: their slip shows the entry number.
    const byNumber = await lookupSlip(merchantId, drawId, `#${entries[0].entryNumber}`);
    expect(byNumber.entry.customerName).toBe('Customer 1');
    await expect(lookupSlip(merchantId, drawId, '  ')).rejects.toThrow(ValidationError);
  });

  it('refuses a customer who already won, even from another of their slips, and disqualified entries', async () => {
    const { campaign, draw, entries, merchantId, drawId } = await closedPhysical({ people: 4 });
    codeSeq += 1;
    const second = await createEntry(campaign, draw, { customerPhone: entries[0].customerPhone, customerName: 'Customer 1', entryCode: `SX-2K26-${codeSeq}` });
    await pickWinner(merchantId, drawId, entries[0].entryCode);

    const looked = await lookupSlip(merchantId, drawId, second.entryCode);
    expect(looked.blocked).toMatchObject({ kind: 'already_won', prize: { rank: 3 } });
    await expect(pickWinner(merchantId, drawId, second.entryCode)).rejects.toThrow('Customer 1 has already won the');

    await LuckyDrawEntry.updateOne({ _id: entries[1]._id }, { $set: { status: 'disqualified' } });
    expect((await lookupSlip(merchantId, drawId, entries[1].entryCode)).blocked.kind).toBe('not_eligible');
    await expect(pickWinner(merchantId, drawId, entries[1].entryCode)).rejects.toThrow(ConflictError);
  });

  it('undoes a pick within a minute and gives that prize to the next slip; not after', async () => {
    const { entries, merchantId, drawId } = await closedPhysical();
    const { winner } = await pickWinner(merchantId, drawId, entries[0].entryCode);

    const { state } = await undoPick(merchantId, drawId, String(winner._id));
    expect(state.filled).toBe(0);
    expect(state.next).toMatchObject({ rank: 3, left: 3 });
    expect(await LuckyDrawAuditLog.countDocuments({ drawId, action: 'winner_pick_undone' })).toBe(1);

    // The undone customer can be drawn again later.
    const again = await pickWinner(merchantId, drawId, entries[0].entryCode);
    expect(again.winner).toMatchObject({ rank: 3, slotIndex: 0 });

    await expect(undoPick(merchantId, drawId, String(again.winner._id), { now: later(61 * 1000) })).rejects.toThrow('undo time is over');
    await expect(undoPick(merchantId, drawId, String(newId()))).rejects.toThrow(NotFoundError);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it('fills the gap left by an undone pick before moving on', async () => {
    const { entries, merchantId, drawId } = await closedPhysical();
    const a = await pickWinner(merchantId, drawId, entries[0].entryCode);
    await pickWinner(merchantId, drawId, entries[1].entryCode);
    await undoPick(merchantId, drawId, String(a.winner._id));
    const c = await pickWinner(merchantId, drawId, entries[2].entryCode);
    expect(c.winner.slotIndex).toBe(0);
  });

  it('Send now messages the winner straight away', async () => {
    const { entries, merchantId, drawId } = await closedPhysical();
    const { winner } = await pickWinner(merchantId, drawId, entries[0].entryCode);
    await sendPickNow(merchantId, drawId, String(winner._id));
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect((await LuckyDrawWinner.findById(winner._id)).status).toBe('notified');
    await expect(undoPick(merchantId, drawId, String(winner._id))).rejects.toThrow(ConflictError);
  });

  it('two tabs picking at once never share a slot or give one customer two prizes', async () => {
    const { entries, merchantId, drawId } = await closedPhysical();
    const results = await Promise.allSettled([
      pickWinner(merchantId, drawId, entries[0].entryCode),
      pickWinner(merchantId, drawId, entries[1].entryCode),
      pickWinner(merchantId, drawId, entries[2].entryCode),
    ]);
    const saved = await LuckyDrawWinner.find({ drawId }).lean();
    expect(new Set(saved.map((w) => w.slotIndex)).size).toBe(saved.length);
    expect(saved.length).toBe(results.filter((r) => r.status === 'fulfilled').length);

    const same = await Promise.allSettled([pickWinner(merchantId, drawId, entries[5].entryCode), pickWinner(merchantId, drawId, entries[5].entryCode)]);
    expect(same.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await LuckyDrawWinner.countDocuments({ drawId, customerPhone: entries[5].customerPhone })).toBe(1);
  });

  it('with fewer customers than prizes, ends on the grand prize and leaves the smallest prizes out', async () => {
    const { entries, merchantId, drawId } = await closedPhysical({ people: 2 });
    const a = await pickWinner(merchantId, drawId, entries[0].entryCode);
    const b = await pickWinner(merchantId, drawId, entries[1].entryCode);
    expect([a.winner.rank, b.winner.rank]).toEqual([2, 1]);
    expect(b.state.totalSlots).toBe(2);
    expect(b.state.prizeSlots).toBe(6);
    expect(b.state.prizes.find((p) => p.rank === 3).toAward).toBe(0);
  });

  it('finishes early only when every prize has a winner or nobody is left; finishing ends the undo time', async () => {
    const { entries, merchantId, drawId } = await closedPhysical({ people: 3 });
    await expect(finishPicking(merchantId, drawId)).rejects.toThrow('Pick at least one winner first');
    await pickWinner(merchantId, drawId, entries[0].entryCode);
    await expect(finishPicking(merchantId, drawId)).rejects.toThrow('2 prizes still need a winner');

    // The last customer is disqualified: nobody is left, so the draw can finish with a prize unfilled.
    await pickWinner(merchantId, drawId, entries[1].entryCode);
    await LuckyDrawEntry.updateOne({ _id: entries[2]._id }, { $set: { status: 'disqualified' } });
    const done = await finishPicking(merchantId, drawId);
    expect(done.completed).toBe(true);
    expect(sendSms).toHaveBeenCalledTimes(2);
    await expect(pickWinner(merchantId, drawId, entries[2].entryCode)).rejects.toThrow('This draw is finished');
  });

  it('the cron completes a fully picked draw once the undo time is over', async () => {
    const { entries, merchantId, drawId } = await closedPhysical({ people: 1 });
    await pickWinner(merchantId, drawId, entries[0].entryCode);
    expect((await settleAllPicking()).completed).toBe(0);
    expect((await settleAllPicking(later(61 * 1000))).completed).toBe(1);
    expect((await LuckyDraw.findById(drawId)).status).toBe('completed');
  });

  it('refuses before entries close, for other merchants and draw types, and an empty draw', async () => {
    const open = await createCampaign({ drawType: 'physical', prizeTiers: prizes });
    const openDraw = await createOpenDraw(open);
    const e = await createEntry(open, openDraw, { entryCode: 'SX-2K26-999001' });
    await expect(pickWinner(String(open.merchantId), String(openDraw._id), e.entryCode)).rejects.toThrow('You can pick the winners once entries close');
    expect((await getPickState(String(open.merchantId), String(openDraw._id))).entriesOpen).toBe(true);

    const { entries, drawId } = await closedPhysical({ people: 2 });
    await expect(pickWinner(String(newId()), drawId, entries[0].entryCode)).rejects.toThrow(NotFoundError);
    await expect(getPickState(String(newId()), drawId)).rejects.toThrow(NotFoundError);

    const digital = await closedPhysical({ drawType: 'digital', people: 2 });
    await expect(pickWinner(digital.merchantId, digital.drawId, digital.entries[0].entryCode)).rejects.toThrow(ConflictError);

    const empty = await closedPhysical({ people: 0 });
    const emptyState = await getPickState(empty.merchantId, empty.drawId);
    expect(emptyState.customerCount).toBe(0);
  });
});
