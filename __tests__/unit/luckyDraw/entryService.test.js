import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import LuckyDraw from '@/models/luckyDrawModel';
import LuckyDrawEntry from '@/models/luckyDrawEntryModel';
import LuckyDrawWinner from '@/models/luckyDrawWinnerModel';
import Store from '@/models/storeModel';
import { findNearestStore } from '@/lib/services/luckyDraw/locationCheck';
import {
  createEntry,
  generateEntryCode,
  shouldSendConfirmation,
  getEntryStatus,
  withUniqueEntryCode,
} from '@/lib/services/luckyDraw/entryService';
import { ALREADY_REGISTERED_MESSAGE, DATE_CHANGE_NOTICE } from '@/lib/luckyDraw/constants';
import { ValidationError, ConflictError, NotFoundError } from '@/lib/errors';
import { createCampaign, createOpenDraw, createStoresFor, newId, DAY } from '../../helpers/luckyDrawFixtures';

beforeAll(() => LuckyDraw.init());

// Store fixture is at Mumbai (19.076, 72.8777). This point is ~150 m away.
const NEAR = { latitude: 19.0772, longitude: 72.8785 };
// Delhi, ~1150 km away.
const FAR = { latitude: 28.6139, longitude: 77.209 };


// QR entries reach createEntry with the store the server verified (store QR + OTP / live QR).
const submit = (campaign, overrides = {}) => ({
  campaignId: String(campaign._id),
  storeId: String(campaign.assignedStores?.[0]?.storeId ?? newId()),
  customerName: 'Asha Verma',
  customerMobile: '9876543210',
  customerEmail: 'asha@example.com',
  billAmount: 1200,
  consent: true,
  ...NEAR,
  ...overrides,
});
const perBill = { entryRule: 'one_per_bill' };

describe('findNearestStore', () => {
  const stores = [
    { storeName: 'A', latitude: 19.076, longitude: 72.8777, status: 'active' },
    { storeName: 'B', latitude: 19.2, longitude: 72.9, status: 'active' },
    { storeName: 'Closed', latitude: 19.0772, longitude: 72.8785, status: 'inactive' },
  ];
  it('returns the closest active store with a rounded distance', () => {
    const nearest = findNearestStore(stores, 19.0772, 72.8785);
    expect(nearest.store.storeName).toBe('A');
    expect(Number.isInteger(nearest.distance)).toBe(true);
  });
  it('returns null when nothing is active', () => {
    expect(findNearestStore([{ status: 'inactive', latitude: 1, longitude: 1 }], 1, 1)).toBeNull();
  });
});

describe('createEntry', () => {
  it('grants one numbered entry with an SX entry id and attaches it to the open draw', async () => {
    const campaign = await createCampaign();

    const result = await createEntry(submit(campaign, { verificationMode: 'dynamic_qr', mobileVerified: true }));

    expect(result).toMatchObject({ entriesGranted: 1, totalEntries: 1, entryNumber: 1, campaignName: campaign.name, storeName: 'Main Store' });
    expect(result.entryCode).toMatch(/^SX-2K\d{2}-[1-9]\d{5}$/);
    expect(result.entry).toMatchObject({
      source: 'qr',
      entryNumber: 1,
      entriesGranted: 1,
      status: 'eligible',
      verificationMode: 'dynamic_qr',
      mobileVerified: true,
      customerKey: '9876543210',
    });
    expect(result.entry.consents.participation).toMatchObject({ accepted: true, version: expect.any(String) });
    expect(result.entry.consents.marketing.accepted).toBe(false);
    const draw = await LuckyDraw.findOne({ campaignId: campaign._id, status: 'scheduled' });
    expect(String(result.entry.drawId)).toBe(String(draw._id));
    expect(new Date(result.drawDate)).toEqual(draw.drawDate);
    expect((await LuckyDrawCampaign.findById(campaign._id)).entryCounter).toBe(1);
  });

  it('gives every entry its own random id, across campaigns too', async () => {
    const a = await createCampaign();
    const b = await createCampaign();
    const first = await createEntry(submit(a));
    const second = await createEntry(submit(b));
    expect(first.entryCode).toMatch(/^SX-2K\d{2}-\d{6}$/);
    expect(second.entryCode).toMatch(/^SX-2K\d{2}-\d{6}$/);
    expect(second.entryCode).not.toBe(first.entryCode);
  });

  it('records marketing consent separately, only when given', async () => {
    const campaign = await createCampaign();
    const result = await createEntry(submit(campaign, { marketingConsent: true }));
    expect(result.entry.consents.marketing).toMatchObject({ accepted: true });
    expect(result.entry.consents.marketing.at).toBeTruthy();
  });

  describe('one entry per customer (the default)', () => {
    it('refuses a second entry from the same number, at the same or another store', async () => {
      const other = { storeId: newId(), storeName: 'Second Store', city: 'Pune', latitude: 18.52, longitude: 73.85, status: 'active' };
      const base = await createCampaign();
      await LuckyDrawCampaign.updateOne({ _id: base._id }, { $push: { assignedStores: other } });
      const campaign = await LuckyDrawCampaign.findById(base._id);
      await createStoresFor(campaign);

      await createEntry(submit(campaign));
      await expect(createEntry(submit(campaign, { billAmount: 5000 }))).rejects.toMatchObject({ code: 'ALREADY_REGISTERED', statusCode: 409 });
      await expect(createEntry(submit(campaign, { storeId: String(other.storeId) }))).rejects.toThrow(ALREADY_REGISTERED_MESSAGE);
      expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(1);
    });

    it('lets the same number enter a different campaign', async () => {
      const a = await createCampaign();
      const b = await createCampaign();
      await createEntry(submit(a));
      await expect(createEntry(submit(b))).resolves.toBeDefined();
    });

    it('saves exactly one entry when the same number submits at the same moment', async () => {
      await LuckyDrawEntry.init();
      const campaign = await createCampaign();
      const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => createEntry(submit(campaign))));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((x) => x.status === 'rejected')) expect(r.reason.code).toBe('ALREADY_REGISTERED');
      expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(1);
    });

    it('tells staff the number is already entered', async () => {
      const campaign = await createCampaign({ drawType: 'physical' });
      const staff = { source: 'staff' };
      await createEntry(submit(campaign, staff));
      await expect(createEntry(submit(campaign, { ...staff, billAmount: 900 }))).rejects.toThrow(/already entered/);
    });
  });

  describe('one entry per bill (optional rule)', () => {
    it('accumulates entries across bills from the same customer', async () => {
      const campaign = await createCampaign(perBill);
      await createEntry(submit(campaign, { billAmount: 1200 }));
      const second = await createEntry(submit(campaign, { billAmount: 300 }));
      expect(second.entriesGranted).toBe(1);
      expect(second.totalEntries).toBe(2);
      expect(second.entry.customerKey).toBeUndefined();
      expect(await LuckyDrawEntry.countDocuments({ campaignId: campaign._id })).toBe(2);
    });

    it('rejects an immediate duplicate of the same bill, but allows it after a minute', async () => {
      const campaign = await createCampaign(perBill);
      await createEntry(submit(campaign));
      await expect(createEntry(submit(campaign))).rejects.toThrow(/just submitted/);
      const later = new Date(Date.now() + 61 * 1000);
      await expect(createEntry(submit(campaign), later)).resolves.toBeDefined();
    });
  });

  it.each([
    ['a draft campaign', { status: 'draft' }],
    ['a paused campaign', { status: 'paused' }],
    ['an ended campaign', { status: 'ended' }],
    ['a campaign that has not started', { startDate: new Date(Date.now() + DAY), endDate: new Date(Date.now() + 5 * DAY) }],
    ['a campaign past its end date', { startDate: new Date(Date.now() - 5 * DAY), endDate: new Date(Date.now() - DAY) }],
  ])('rejects entries for %s', async (_label, patch) => {
    const campaign = await createCampaign(patch);
    await expect(createEntry(submit(campaign))).rejects.toThrow(ConflictError);
  });

  it.each([
    ['a short name', { customerName: 'A' }, /name/i],
    ['a bad mobile', { customerMobile: '12345' }, /10 digits/],
    ['a negative bill', { billAmount: -1 }, /bill amount/i],
    ['a string bill', { billAmount: '1200' }, /bill amount/i],
    ['no consent', { consent: false }, /accept/i],
  ])('rejects %s', async (_label, patch, message) => {
    const campaign = await createCampaign();
    await expect(createEntry(submit(campaign, patch))).rejects.toThrow(ValidationError);
    await expect(createEntry(submit(campaign, patch))).rejects.toThrow(message);
  });

  it('treats unknown and malformed campaign ids as not found', async () => {
    await expect(createEntry({ ...submit({ _id: newId() }) })).rejects.toThrow(NotFoundError);
    await expect(createEntry({ ...submit({ _id: 'nope' }) })).rejects.toThrow(NotFoundError);
  });

  it('accepts a bill equal to the minimum and refuses one rupee less', async () => {
    const campaign = await createCampaign({ minBillAmount: 1500 });
    await expect(createEntry(submit(campaign, { billAmount: 1499 }))).rejects.toThrow('Bills of ₹1,500 or more can enter this draw');
    expect(await LuckyDrawEntry.countDocuments()).toBe(0);
    await expect(createEntry(submit(campaign, { billAmount: 1500 }))).resolves.toMatchObject({ entriesGranted: 1 });
  });

  it('accepts a ₹0 bill when the minimum is 0', async () => {
    const campaign = await createCampaign({ minBillAmount: 0 });
    await expect(createEntry(submit(campaign, { billAmount: 0 }))).resolves.toMatchObject({ entryNumber: 1 });
  });

  it('hands out different numbers to entries saved at the same moment', async () => {
    const campaign = await createCampaign();
    const results = await Promise.all(
      ['9000000001', '9000000002', '9000000003', '9000000004', '9000000005'].map((customerMobile) => createEntry(submit(campaign, { customerMobile }))),
    );
    expect(results.map((r) => r.entryNumber).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(results.map((r) => r.entryCode)).size).toBe(5);
  });

  it('takes QR entries for a physical draw too (winners are still picked in the shop)', async () => {
    const campaign = await createCampaign({ drawType: 'physical' });
    await expect(createEntry(submit(campaign))).resolves.toMatchObject({ entryNumber: 1 });
  });

  it('needs the verified store on a QR entry', async () => {
    const campaign = await createCampaign();
    await expect(createEntry(submit(campaign, { storeId: null }))).rejects.toMatchObject({ code: 'SCAN_AGAIN' });
  });

  it('refuses a store outside the draw, an inactive store and a store the merchant closed', async () => {
    const campaign = await createCampaign();
    await expect(createEntry(submit(campaign, { storeId: String(newId()) }))).rejects.toThrow('This QR code is not for a store in this draw.');
    await expect(createEntry(submit(campaign, { storeId: 'not-an-id' }))).rejects.toMatchObject({ code: 'WRONG_STORE' });

    await createStoresFor(campaign, 'inactive');
    await expect(createEntry(submit(campaign))).rejects.toMatchObject({ code: 'STORE_INACTIVE' });

    const unlisted = await createCampaign({}, { withStores: false });
    await expect(createEntry(submit(unlisted))).rejects.toMatchObject({ code: 'STORE_INACTIVE' });
  });

  it('takes staff entries at the chosen store without a location check', async () => {
    const campaign = await createCampaign({ drawType: 'physical', requireLocation: true });
    const staffId = newId();
    const result = await createEntry({ ...submit(campaign, FAR), source: 'staff', addedByAccountId: staffId });
    expect(result.entry).toMatchObject({ source: 'staff', distanceMeters: null, verificationMode: 'staff_entry', mobileVerified: false });
    expect(String(result.entry.addedByAccountId)).toBe(String(staffId));
  });

  it('refuses staff entries for a digital draw, and a store outside the draw', async () => {
    const digital = await createCampaign({ drawType: 'digital' });
    await expect(createEntry({ ...submit(digital), source: 'staff' })).rejects.toThrow(/only takes entries by QR/);
    const live = await createCampaign({ drawType: 'live_online' });
    await expect(createEntry({ ...submit(live), source: 'staff', storeId: null })).rejects.toThrow(/Choose one of the stores/);
  });
});

describe('createEntry: optional customer fields', () => {
  it('ignores gender and date of birth unless the owner asked for them', async () => {
    const campaign = await createCampaign();
    const result = await createEntry(submit(campaign, { gender: 'female', dateOfBirth: '1990-05-01' }));
    expect(result.entry.gender).toBeNull();
    expect(result.entry.dateOfBirth).toBeNull();
  });

  it('stores them when optional, and insists when required', async () => {
    const optional = await createCampaign({ customerFields: { gender: 'optional', dateOfBirth: 'optional' } });
    const saved = await createEntry(submit(optional, { gender: 'female', dateOfBirth: '1990-05-01' }));
    expect(saved.entry.gender).toBe('female');
    expect(new Date(saved.entry.dateOfBirth).getUTCFullYear()).toBe(1990);
    await expect(createEntry(submit(optional, { customerMobile: '9876500100' }))).resolves.toBeDefined();
    await expect(createEntry(submit(optional, { gender: 'robot', customerMobile: '9876500101' }))).rejects.toThrow(/gender/);

    const required = await createCampaign({ customerFields: { gender: 'required', dateOfBirth: 'required' } });
    await expect(createEntry(submit(required))).rejects.toThrow(/gender/i);
    await expect(createEntry(submit(required, { gender: 'male' }))).rejects.toThrow(/date of birth/);
    await expect(createEntry(submit(required, { gender: 'male', dateOfBirth: '2999-01-01' }))).rejects.toThrow(/valid date of birth/);
  });
});

// A point `meters` due north of the fixture store (19.076, 72.8777).
const north = (meters) => ({ latitude: 19.076 + meters / 111320, longitude: 72.8777 });
const store = (storeName, { latitude, longitude }) => ({ storeId: newId(), storeName, city: 'X', latitude, longitude, status: 'active' });

describe('createEntry: optional GPS check (requireLocation)', () => {
  const located = { requireLocation: true };

  it('is off by default: no location needed', async () => {
    const campaign = await createCampaign();
    const result = await createEntry(submit(campaign, { latitude: undefined, longitude: undefined }));
    expect(result.entry.distanceMeters).toBeNull();
  });

  it('allows 250 m, plus the phone\'s GPS accuracy capped at 200 m', async () => {
    const campaign = await createCampaign({ ...located, ...perBill });
    await expect(createEntry(submit(campaign, north(350)))).rejects.toThrow(/about 350m away .* within 250m to enter/);

    const widened = await createEntry(submit(campaign, { ...north(350), accuracy: 150, customerMobile: '9876500010' }));
    expect(widened.entry.distanceMeters).toBe(350);

    await expect(createEntry(submit(campaign, { ...north(500), accuracy: 5000, customerMobile: '9876500011' }))).rejects.toThrow(/about 4\d\dm away .* within 450m to enter/);
    await expect(createEntry(submit(campaign, { ...north(240), accuracy: -30, customerMobile: '9876500012' }))).resolves.toBeDefined();
  });

  it('requires a location unless the check is skipped (wholesale)', async () => {
    const campaign = await createCampaign(located);
    await expect(createEntry(submit(campaign, { latitude: undefined, longitude: undefined }))).rejects.toThrow(/location/i);
    const result = await createEntry(submit(campaign, { latitude: undefined, longitude: undefined, skipLocationCheck: true }));
    expect(result.entry.distanceMeters).toBeNull();
  });

  it('checks against the store\'s current location, not the one saved at publishing', async () => {
    const campaign = await createCampaign(located);
    const { storeId } = campaign.assignedStores[0];
    const moved = { latitude: 19.1, longitude: 72.9 };
    await Store.collection.updateOne({ _id: storeId }, { $set: moved });

    await expect(createEntry(submit(campaign, north(20)))).rejects.toThrow(/away from the store/);
    const result = await createEntry(submit(campaign, { ...moved, customerMobile: '9876500020' }));
    expect(result.entry.distanceMeters).toBe(0);
  });

  it('says the QR is not valid here when the store has no location', async () => {
    const campaign = await createCampaign({ ...located, assignedStores: [store('No GPS', { latitude: null, longitude: null })] });
    await expect(createEntry(submit(campaign))).rejects.toThrow(/not valid at your current location/);
  });
});

describe('createEntry: email and bill', () => {
  it('stores the email in lower case; it is optional but must be valid when given', async () => {
    const campaign = await createCampaign();
    const result = await createEntry(submit(campaign, { customerEmail: ' Asha.Verma@Example.COM ' }));
    expect(result.entry.customerEmail).toBe('asha.verma@example.com');
    const none = await createEntry(submit(campaign, { customerEmail: undefined, customerMobile: '9876500001' }));
    expect(none.entry.customerEmail).toBeNull();
    await expect(createEntry(submit(campaign, { customerEmail: 'asha@', customerMobile: '9876500002' }))).rejects.toThrow(ValidationError);
  });

  it('takes a QR entry without a bill, and still refuses one that is given under the minimum', async () => {
    const campaign = await createCampaign({ minBillAmount: 1000 });
    const result = await createEntry(submit(campaign, { billAmount: undefined }));
    expect(result.entry.billAmount).toBeNull();
    await expect(createEntry(submit(campaign, { billAmount: 999, customerMobile: '9876500003' }))).rejects.toThrow(/₹1,000 or more/);
  });

  it('needs the bill on a staff entry; email stays optional', async () => {
    const campaign = await createCampaign({ drawType: 'physical' });
    const staff = { source: 'staff', latitude: undefined, longitude: undefined };
    await expect(createEntry(submit(campaign, { ...staff, billAmount: undefined }))).rejects.toThrow(/bill amount/i);
    await expect(createEntry(submit(campaign, { ...staff, customerEmail: '' }))).resolves.toBeDefined();
  });
});

describe('confirmEntry', () => {
  it('reports the SMS and the email separately, once per number in 10 minutes', async () => {
    const { confirmEntry } = require('@/lib/services/luckyDraw/entryService');
    const campaign = await createCampaign(perBill);
    const first = await createEntry(submit(campaign));
    const args = { drawId: first.drawId, customerPhone: '9876543210', customerEmail: 'asha@example.com', campaignName: campaign.name, entryNumber: 1, drawDate: first.drawDate };
    expect(await confirmEntry(args)).toEqual({ smsSent: true, emailSent: true });
    await createEntry(submit(campaign, { billAmount: 1300 }));
    expect(await confirmEntry(args)).toEqual({ smsSent: false, emailSent: false });
  });

  it('a verified entry always gets its own email; the SMS keeps the limit', async () => {
    const { confirmEntry } = require('@/lib/services/luckyDraw/entryService');
    const campaign = await createCampaign(perBill);
    const first = await createEntry(submit(campaign));
    const second = await createEntry(submit(campaign, { billAmount: 1300 }));
    const args = { verified: true, drawId: first.drawId, customerPhone: '9876543210', customerEmail: 'asha@example.com', campaignName: campaign.name, drawDate: first.drawDate };
    expect(await confirmEntry({ ...args, entryId: second.entry._id })).toEqual({ smsSent: false, emailSent: true });
    // Once per entry, whoever asks again.
    expect(await confirmEntry({ ...args, entryId: second.entry._id })).toEqual({ smsSent: false, emailSent: false });
    expect((await LuckyDrawEntry.findById(second.entry._id).lean()).ticketEmail).toMatchObject({ status: 'sent', tries: 1 });
    expect((await LuckyDrawEntry.findById(first.entry._id).lean()).ticketEmail).toBeUndefined();
  });
});

describe('sendEntryConfirmation', () => {
  it('texts the first entry only and never throws', async () => {
    const { sendEntryConfirmation } = require('@/lib/services/luckyDraw/entryService');
    const campaign = await createCampaign(perBill);
    const first = await createEntry(submit(campaign));
    const args = { drawId: first.drawId, customerPhone: '9876543210', campaignName: campaign.name, drawDate: first.drawDate };
    expect(await sendEntryConfirmation(args)).toBe(true);
    await createEntry(submit(campaign, { billAmount: 1300 }));
    expect(await sendEntryConfirmation(args)).toBe(false);
  });
});

describe('shouldSendConfirmation', () => {
  it('is true for a first entry and false once more entries arrive within 10 minutes', async () => {
    const campaign = await createCampaign(perBill);
    const first = await createEntry(submit(campaign, { billAmount: 1200 }));
    const args = { drawId: first.entry.drawId, customerPhone: '9876543210' };
    expect(await shouldSendConfirmation(args)).toBe(true);
    await createEntry(submit(campaign, { billAmount: 1300 }));
    expect(await shouldSendConfirmation(args)).toBe(false);
  });

  it('is true again after the window passes', async () => {
    const campaign = await createCampaign(perBill);
    const first = await createEntry(submit(campaign, { billAmount: 1200 }));
    await createEntry(submit(campaign, { billAmount: 1300 }));
    const args = { drawId: first.entry.drawId, customerPhone: '9876543210', now: new Date(Date.now() + 11 * 60 * 1000) };
    expect(await shouldSendConfirmation(args)).toBe(true);
  });
});

describe('getEntryStatus', () => {
  it('shows the current date, the previous date, the customer\'s total and the notice', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign);
    const previous = new Date(Date.now() + 3 * DAY);
    await LuckyDraw.updateOne(
      { _id: draw._id },
      {
        $push: {
          dateHistory: {
            previousDate: previous,
            newDate: draw.drawDate,
            changedByAccountId: campaign.merchantId,
            changedAt: new Date(),
          },
        },
      },
    );
    await createEntry(submit(campaign, { billAmount: 1200 }));

    const status = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });

    expect(status.campaignName).toBe(campaign.name);
    expect(status.drawStatus).toBe('scheduled');
    expect(new Date(status.drawDate)).toEqual(draw.drawDate);
    expect(new Date(status.previousDrawDate)).toEqual(previous);
    expect(status.totalEntries).toBe(1);
    expect(status.revealInProgress).toBe(false);
    expect(status.notice).toBe(DATE_CHANGE_NOTICE);
    expect(status.wins).toEqual([]);
  });

  it('does not report a moved entries-close date as the previous draw date', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign);
    const stamp = { changedByAccountId: campaign.merchantId, changedAt: new Date() };
    const earlierDraw = new Date(Date.now() + 2 * DAY);
    await LuckyDraw.updateOne(
      { _id: draw._id },
      {
        $push: {
          dateHistory: {
            $each: [
              { kind: 'reveal', previousDate: earlierDraw, newDate: draw.drawDate, ...stamp },
              { kind: 'entries_close', previousDate: new Date(Date.now() + DAY), newDate: campaign.endDate, ...stamp },
            ],
          },
        },
      },
    );

    const status = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });
    expect(new Date(status.previousDrawDate)).toEqual(earlierDraw);

    await LuckyDraw.updateOne({ _id: draw._id }, { $pop: { dateHistory: -1 } });
    const onlyClose = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });
    expect(onlyClose.previousDrawDate).toBeNull();
  });

  it('reports wins without ever exposing the claim code', async () => {
    const campaign = await createCampaign();
    const draw = await createOpenDraw(campaign, { status: 'completed' });
    await LuckyDrawWinner.create({
      drawId: draw._id,
      campaignId: campaign._id,
      merchantId: campaign.merchantId,
      rank: 1,
      entryId: newId(),
      customerName: 'Asha Verma',
      customerPhone: '9876543210',
      prizeDescription: 'Smart TV',
      claimCode: 'SECRET99',
      status: 'notified',
      expiresAt: new Date(Date.now() + DAY),
    });

    const status = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });

    expect(status.wins).toHaveLength(1);
    expect(status.wins[0]).toMatchObject({ rank: 1, prizeDescription: 'Smart TV', status: 'notified' });
    expect(JSON.stringify(status)).not.toContain('SECRET99');
    expect(Object.keys(status.wins[0])).not.toContain('claimCode');
  });

  it('rejects a bad mobile and an unknown campaign', async () => {
    const campaign = await createCampaign();
    await expect(getEntryStatus({ campaignId: String(campaign._id), customerMobile: '123' })).rejects.toThrow(ValidationError);
    await expect(getEntryStatus({ campaignId: String(newId()), customerMobile: '9876543210' })).rejects.toThrow(NotFoundError);
  });
});

describe('getEntryStatus after the draw', () => {
  it('still counts the entries once the draw has finished, and says when a live reveal is under way', async () => {
    const campaign = await createCampaign();
    const entry = await createEntry(submit(campaign));
    await LuckyDraw.updateOne({ _id: entry.drawId }, { $set: { status: 'completed', reveal: { revealedCount: 0, startedAt: new Date() } } });
    await LuckyDrawCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'ended' } });

    const during = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });
    expect(during).toMatchObject({ campaignStatus: 'ended', drawStatus: null, totalEntries: 1, revealInProgress: true, wins: [] });

    await LuckyDraw.updateOne({ _id: entry.drawId }, { $set: { 'reveal.completedAt': new Date() } });
    const after = await getEntryStatus({ campaignId: String(campaign._id), customerMobile: '9876543210' });
    expect(after).toMatchObject({ totalEntries: 1, revealInProgress: false });
  });
});

describe('entry ids', () => {
  it('look like SX-2K26-482125, with the year in IST and six random digits', () => {
    expect(generateEntryCode(new Date('2026-11-25T10:00:00Z'), () => 482125)).toBe('SX-2K26-482125');
    // 31 Dec 2026, 20:00 UTC is already 1 Jan 2027 in India.
    expect(generateEntryCode(new Date('2026-12-31T20:00:00Z'), () => 100000)).toBe('SX-2K27-100000');
    expect(generateEntryCode()).toMatch(/^SX-2K\d{2}-[1-9]\d{5}$/);
  });

  it('are random, not counting up', () => {
    const codes = Array.from({ length: 50 }, () => generateEntryCode());
    expect(new Set(codes).size).toBeGreaterThan(45);
  });

  it('draw a fresh id when one is already taken', async () => {
    const taken = Object.assign(new Error('dup'), { code: 11000, keyPattern: { entryCode: 1 } });
    const tried = [];
    const ids = ['SX-2K26-111111', 'SX-2K26-222222'];
    const result = await withUniqueEntryCode(async (code) => {
      tried.push(code);
      if (code === 'SX-2K26-111111') throw taken;
      return code;
    }, () => ids.shift());
    expect(result).toBe('SX-2K26-222222');
    expect(tried).toEqual(['SX-2K26-111111', 'SX-2K26-222222']);
  });

  it('pass other errors straight through, and give up after the last try', async () => {
    const other = Object.assign(new Error('dup customer'), { code: 11000, keyPattern: { customerKey: 1 } });
    let calls = 0;
    await expect(withUniqueEntryCode(async () => { calls += 1; throw other; }, () => 'SX-2K26-333333')).rejects.toBe(other);
    expect(calls).toBe(1);

    const taken = Object.assign(new Error('dup'), { code: 11000, keyPattern: { entryCode: 1 } });
    calls = 0;
    await expect(withUniqueEntryCode(async () => { calls += 1; throw taken; }, () => 'SX-2K26-444444', 3)).rejects.toBe(taken);
    expect(calls).toBe(3);
  });

  it('give two real entries different ids', async () => {
    const campaign = await createCampaign();
    const first = await createEntry(submit(campaign, { customerMobile: '9000000001' }));
    const second = await createEntry(submit(campaign, { customerMobile: '9000000002' }));
    expect(first.entryCode).not.toBe(second.entryCode);
  });
});
