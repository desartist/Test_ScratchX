import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import { generateClaimCode, normalizeClaimCode, sxCode, uniqueClaimCodes } from '@/lib/services/luckyDraw/claimCode';
import { createCampaign, newId } from '../../helpers/luckyDrawFixtures';

describe('claim codes', () => {
  it('look like SX-2K26-482125, the same format as entry ids', () => {
    expect(generateClaimCode(new Date('2026-11-25T10:00:00Z'), () => 482125)).toBe('SX-2K26-482125');
    // The year is India time: 31 Dec 2026, 20:00 UTC is 1 Jan 2027 in IST.
    expect(sxCode(new Date('2026-12-31T20:00:00Z'), () => 100000)).toBe('SX-2K27-100000');
    for (let i = 0; i < 200; i++) expect(generateClaimCode()).toMatch(/^SX-2K\d{2}-[1-9]\d{5}$/);
  });

  it('are made unique: taken codes and repeats within a draw are redrawn', async () => {
    const campaign = await createCampaign();
    await LuckyDrawWinner.create({
      drawId: newId(), campaignId: campaign._id, merchantId: campaign.merchantId, rank: 1, entryId: newId(),
      customerName: 'Asha', customerPhone: '9000000001', prizeDescription: 'TV', claimCode: 'SX-2K26-111111', expiresAt: new Date(Date.now() + 86400000),
    });
    // The random source repeats a code and offers one already taken; both are skipped.
    const sequence = [111111, 222222, 222222, 333333, 444444];
    const codes = await uniqueClaimCodes(3, { now: new Date('2026-11-25T10:00:00Z'), random: () => sequence.shift() });
    expect(codes).toEqual(['SX-2K26-222222', 'SX-2K26-333333', 'SX-2K26-444444']);
  });

  it('give up with a clear error rather than loop forever', async () => {
    await expect(uniqueClaimCodes(2, { random: () => 555555, attempts: 3 })).rejects.toThrow('Could not create unique claim codes');
  });

  it('are read the way staff type them', () => {
    expect(normalizeClaimCode(' sx-2k26-482125 ')).toBe('SX-2K26-482125');
    expect(normalizeClaimCode('SX2K26482125')).toBe('SX-2K26-482125');
    expect(normalizeClaimCode('sx 2k26 482125')).toBe('SX-2K26-482125');
    // Codes from before the change stay as they were.
    expect(normalizeClaimCode('abcd2345')).toBe('ABCD2345');
    expect(normalizeClaimCode('')).toBe('');
  });
});
