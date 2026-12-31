/** Alerts to retailers about the Lucky Draw add-on: who is told what, once, in the app and by email. */
jest.mock('@/lib/featureFlags', () => ({ LUCKY_DRAW_ENABLED: true, LUCKY_DRAW_ADDON_ENABLED: true }));
jest.mock('@/lib/services/luckyDraw/notifier', () => ({ ...jest.requireActual('@/lib/services/luckyDraw/notifier'), sendEmail: jest.fn() }));

import Account from '@/models/accountModel';
import LuckyDrawActivation from '@/models/luckyDrawActivationModel';
import LuckyDrawAddonAlert from '@/models/luckyDrawAddonAlertModel';
import LuckyDrawCreditLot from '@/models/luckyDrawCreditLotModel';
import LuckyDrawOffer from '@/models/luckyDrawOfferModel';
import Notification from '@/models/notificationModel';
import Subscription from '@/models/subscriptionModel';
import { renderEmail } from '@/lib/emailService';
import { freeEntriesExpiry } from '@/lib/luckyDraw/addonDates';
import { sendAddonAlerts } from '@/lib/services/luckyDraw/addonAlertService';
import { sendEmail } from '@/lib/services/luckyDraw/notifier';
import { createCampaign, newId } from '../../helpers/luckyDrawFixtures';

const flags = jest.requireMock('@/lib/featureFlags');
const ist = (value) => new Date(`${value}+05:30`);
const DAY = 86400000;
const NOON = ist('2027-02-10T12:00:00');

beforeAll(() => Promise.all([LuckyDrawAddonAlert, LuckyDrawActivation, LuckyDrawCreditLot, LuckyDrawOffer].map((m) => m.init())));
beforeEach(async () => {
  flags.LUCKY_DRAW_ADDON_ENABLED = true;
  sendEmail.mockReset().mockResolvedValue({ success: true });
  await LuckyDrawOffer.create({ version: 1, opensAt: ist('2027-01-01T00:00:00'), closesAt: ist('2027-04-01T00:00:00'), freeEntries: 100, freeDays: 30, termsVersion: 'v1' });
});

let n = 0;
async function shop({ plan = {}, ...account } = {}) {
  n += 1;
  const _id = newId();
  await Account.collection.insertOne({ _id, role: 'Merchant', status: 'active', name: 'Asha Stores', email: `s${n}@t.test`, ...account });
  if (plan) await Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: _id, status: 'active', planId: null, planType: 'CORE', purchaseDate: ist('2026-12-01T10:00:00'), ...plan });
  return _id;
}
/** An activated shop with `used` of its 100 free entries used. */
async function active({ used = 0, at = ist('2027-02-09T11:00:00'), paid = 0, draw = true, ...rest } = {}) {
  const merchantId = await shop(rest);
  await LuckyDrawActivation.create({ merchantId, offerId: newId(), offerVersion: 1, termsVersion: 'v1', activatedAt: at, activatedBy: merchantId });
  await LuckyDrawCreditLot.create({ merchantId, kind: 'free', quantity: 100, remaining: 100 - used, expiresAt: freeEntriesExpiry(at, 30), source: `t:${newId()}` });
  if (paid) await LuckyDrawCreditLot.create({ merchantId, kind: 'paid', quantity: paid, remaining: paid, expiresAt: ist('2027-12-01T00:00:00'), source: `t:${newId()}` });
  if (draw) await createCampaign({ merchantId }, { withStores: false });
  return merchantId;
}
const use = (merchantId, used) => LuckyDrawCreditLot.updateOne({ merchantId, kind: 'free' }, { $set: { remaining: 100 - used } });
const keys = async (merchantId) => (await LuckyDrawAddonAlert.find({ merchantId }).sort({ _id: 1 }).lean()).map((a) => a.key);
const run = (now = NOON) => sendAddonAlerts({ now });
const mailed = (title) => sendEmail.mock.calls.filter(([, , data]) => data.title.includes(title));

describe('the offer', () => {
  it('is announced once to who can activate it: in the app for all, by email only with Marketing on', async () => {
    const core = await shop();
    const wantsMarketing = await shop({ notificationPreferences: { marketing: true, subscription: true } });
    const others = [
      await shop({ plan: null }),
      await shop({ plan: { planType: 'SMART' } }), // no entry limit yet
      await shop({ status: 'suspended' }),
      await shop({ role: 'Distributor' }),
      await active(),
    ];
    await run();
    await run(new Date(NOON.getTime() + DAY));
    for (const id of [core, wantsMarketing]) {
      expect(await keys(id)).toEqual(['offer_open']);
      expect(await Notification.find({ ownerId: id }).lean()).toEqual([
        expect.objectContaining({ type: 'lucky_draw', title: 'Lucky Draw is here: 100 free entries', actionUrl: '/lucky-draws/addon', message: expect.stringContaining('by 31 Mar 2027 and get 100 free entries, valid for 30 days') }),
      ]);
    }
    for (const id of others) expect(await keys(id)).not.toContain('offer_open');
    expect(mailed('Lucky Draw is here').map(([to]) => to)).toEqual([(await Account.findById(wantsMarketing).lean()).email]);
  });

  it('in the last 7 days only says it is ending, and nothing before it opens or after it closed', async () => {
    const id = await shop();
    await run(ist('2026-12-31T12:00:00'));
    await run(ist('2027-04-01T12:00:00'));
    expect(await keys(id)).toEqual([]);
    await run(ist('2027-03-26T12:00:00'));
    await run(ist('2027-03-30T12:00:00'));
    expect(await keys(id)).toEqual(['offer_ending:2027-03-31']);
  });

  it('waits for the day: never at night', async () => {
    const id = await shop();
    for (const time of ['00:05', '09:59', '20:00', '23:30']) await run(ist(`2027-02-10T${time}:00`));
    expect(await keys(id)).toEqual([]);
    await run(ist('2027-02-10T10:00:00'));
    expect(await keys(id)).toEqual(['offer_open']);
  });
});

describe('after activating', () => {
  it('says so at once, and after 3 days without a draw reminds once', async () => {
    const id = await active({ draw: false });
    await run(ist('2027-02-09T23:00:00'));
    expect(await keys(id)).toEqual(['activated']);
    expect(mailed('activated')[0][2]).toMatchObject({ path: '/lucky-draws/new', lines: ['100 free entries were added to your account. You can use them until 10 Mar 2027.'] });
    await run(ist('2027-02-11T12:00:00'));
    expect(await keys(id)).toEqual(['activated']);
    for (const day of ['12', '13']) await run(ist(`2027-02-${day}T12:00:00`));
    expect(await keys(id)).toEqual(['activated', 'no_draw']);
    const started = await active();
    await run(ist('2027-02-13T12:00:00'));
    expect(await keys(started)).toEqual(['activated']);
  });

  it('80, 90 and 100 used: once each, and only the highest when several are passed', async () => {
    const id = await active({ used: 79 });
    await run();
    expect(await keys(id)).toEqual(['activated']);
    await use(id, 85);
    await run();
    await run();
    expect(mailed('85 of your 100 free Lucky Draw entries are used')).toHaveLength(1);
    expect(mailed('85 of')[0][2].lines[0]).toBe('15 free entries left, until 10 Mar 2027.');
    await use(id, 100);
    // Also at night: this one can't wait.
    await run(ist('2027-02-10T23:00:00'));
    expect(await keys(id)).toEqual(['activated', 'used_80', 'used_100']);
    expect(mailed('used all 100')[0][2].lines[0]).toMatch(/New customers can’t enter until you add entries/);

    const paid = await active({ used: 100, paid: 40 });
    await run();
    expect(await keys(paid)).toEqual(['activated', 'used_100']);
    expect(mailed('used all 100').at(-1)[2].lines[0]).toBe('You still have 40 paid entries, so customers can keep entering.');
  });

  it('7 days before the free ones end, and when they have, only while some are left', async () => {
    const some = await active({ used: 60 });
    const none = await active({ used: 100 });
    await run(ist('2027-03-03T12:00:00'));
    expect(await keys(some)).toEqual(['activated']);
    await run(ist('2027-03-04T12:00:00'));
    await run(ist('2027-03-11T12:00:00'));
    await run(ist('2027-03-12T12:00:00'));
    expect(await keys(some)).toEqual(['activated', 'free_ending', 'free_expired']);
    expect(mailed('have ended')[0][2].lines[0]).toBe('40 of your 100 free entries were not used and ended on 10 Mar 2027.');
    expect(await keys(none)).toEqual(['activated', 'used_100']);
  });
});

describe('older Smart retailers', () => {
  const smart = (until, extra) => shop({ plan: { planType: 'SMART', unlimitedScratches: { grantedAt: ist('2026-03-01T00:00:00'), validUntil: ist(until) } }, ...extra });

  it('are warned 14 days before their entry limit starts, with the draw it affects', async () => {
    const id = await smart('2027-02-24T00:00:00');
    await createCampaign({ merchantId: id, name: 'Diwali Draw', endDate: ist('2027-03-05T21:00:00') }, { withStores: false });
    await run(ist('2027-02-09T12:00:00'));
    expect(await keys(id)).toEqual([]);
    await run(ist('2027-02-10T12:00:00'));
    await run(ist('2027-02-20T12:00:00'));
    expect(await keys(id)).toEqual(['unlimited_ending:2027-02-23']);
    const [[to, template, data]] = mailed('unlimited Lucky Draw entries end on 23 Feb 2027');
    expect(to).toBe((await Account.findById(id).lean()).email);
    expect(template).toBe('luckyDrawAddonAlert');
    expect(data.lines.join(' ')).toMatch(/after that day, new customers can enter only with the Lucky Draw add-on\. This affects “Diwali Draw”, which takes entries until 5 Mar 2027\. You can activate the add-on once your unlimited entries end, until 31 Mar 2027: 100 free entries for 30 days/i);
    expect(await Notification.countDocuments({ ownerId: id, severity: 'high' })).toBe(1);
  });

  it('are told to contact us when the free offer is over by then; who never ran a draw is not bothered', async () => {
    const id = await smart('2027-04-10T00:00:00');
    await createCampaign({ merchantId: id, status: 'ended', endDate: ist('2027-01-05T21:00:00') }, { withStores: false });
    const never = await smart('2027-04-10T00:00:00');
    await createCampaign({ merchantId: never, status: 'draft' }, { withStores: false });
    await run(ist('2027-03-30T12:00:00'));
    expect(await keys(never)).toEqual([]);
    const data = mailed('end on 9 Apr 2027')[0][2];
    expect(data).toMatchObject({ path: '/support', label: 'Contact Support' });
    expect(data.lines.join(' ')).toContain('Please contact us before that day');
    expect(data.lines.join(' ')).not.toContain('This affects');
  });
});

describe('sending', () => {
  it('two jobs at once tell each thing once', async () => {
    const ids = await Promise.all([active({ used: 80 }), active({ used: 80 }), shop()]);
    await Promise.all([run(), run(), run()]);
    for (const id of ids) {
      const told = await keys(id);
      expect(new Set(told).size).toBe(told.length);
      expect(await Notification.countDocuments({ ownerId: id })).toBe(told.length);
    }
    expect(sendEmail).toHaveBeenCalledTimes(4);
  });

  it('a failed email is tried 3 times in all, and the app shows it from the start', async () => {
    const id = await active();
    sendEmail.mockResolvedValue({ success: false });
    const at = (minutes) => new Date(NOON.getTime() + minutes * 60000);
    for (const minutes of [0, 5, 16, 20, 32, 60, 120]) await run(at(minutes));
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(await LuckyDrawAddonAlert.findOne({ merchantId: id }).lean()).toMatchObject({ key: 'activated', email: 'failed', tries: 3 });
    expect(await Notification.countDocuments({ ownerId: id })).toBe(1);
  });

  it('goes only to the app for who switched these emails off, or has no address', async () => {
    const off = await active({ notificationPreferences: { subscription: false, marketing: false } });
    const none = await active({ email: null });
    await run();
    expect(sendEmail).not.toHaveBeenCalled();
    for (const id of [off, none]) expect(await Notification.countDocuments({ ownerId: id })).toBe(1);
  });

  it('sends at most `limit` a run, and the rest on the next', async () => {
    for (let i = 0; i < 5; i += 1) await shop();
    expect((await sendAddonAlerts({ now: NOON, limit: 3 })).sent).toBe(3);
    expect((await sendAddonAlerts({ now: NOON, limit: 3 })).sent).toBe(2);
    expect((await sendAddonAlerts({ now: NOON, limit: 3 })).sent).toBe(0);
  });

  it('never throws, and does nothing while switched off or without an offer', async () => {
    await active();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const broken = jest.spyOn(LuckyDrawActivation, 'find').mockImplementationOnce(() => {
      throw new Error('db down');
    });
    expect(await run()).toEqual({ sent: 0 });
    broken.mockRestore();
    errors.mockRestore();
    flags.LUCKY_DRAW_ADDON_ENABLED = false;
    expect(await run()).toEqual({ sent: 0 });
    flags.LUCKY_DRAW_ADDON_ENABLED = true;
    await LuckyDrawOffer.deleteMany({});
    expect(await run()).toEqual({ sent: 0 });
    expect(await LuckyDrawAddonAlert.countDocuments()).toBe(0);
  });
});

it('the email greets, says it, and has the button; names are escaped', () => {
  const url = process.env.APP_URL;
  process.env.APP_URL = 'https://app.test/';
  const { subject, html, text } = renderEmail('luckyDrawAddonAlert', { merchantName: 'A <b>', title: 'You’ve used all', lines: ['One.', 'Two “<i>”.'], path: '/lucky-draws/usage', label: 'View Plan & Usage' });
  if (url === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = url;
  expect(subject).toBe('You’ve used all');
  expect(html).toContain('href="https://app.test/lucky-draws/usage"');
  expect(html).toContain('Hi A &lt;b&gt;,');
  expect(html).not.toMatch(/<i>|undefined/);
  expect(text).toContain('View Plan & Usage: https://app.test/lucky-draws/usage');
});
