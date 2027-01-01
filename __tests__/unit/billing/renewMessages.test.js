/** When the 365 days are ending or over, every email, alert and message leads to Renew, never to scratch packs. */
const mockSend = jest.fn().mockResolvedValue({ messageId: 'x' });
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: () => ({ sendMail: (...args) => mockSend(...args) }) }, createTransport: () => ({ sendMail: (...args) => mockSend(...args) }) }));
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('next/navigation', () => ({ redirect: jest.fn() }));

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import Subscription from '@/models/subscriptionModel';
import { checkScratchEntitlement } from '@/lib/guards/scratchEntitlementGuard';
import { checkScratchExpiry } from '@/lib/crons/checkScratchExpiry';
import { scratchExpiryCronJob } from '@/lib/crons/scratchExpiryCron';

const DAY = 86400000;
const url = process.env.APP_URL;
beforeEach(() => {
  process.env.APP_URL = 'https://app.test';
  mockSend.mockClear();
});
afterAll(() => {
  if (url === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = url;
});

async function retailer(daysLeft) {
  const _id = new mongoose.Types.ObjectId();
  await Account.collection.insertOne({ _id, role: 'Merchant', name: 'Asha <b>', email: `${_id}@t.test` });
  await Subscription.collection.insertOne({ ownerId: _id, merchantId: _id, ownerType: 'merchant', status: 'active', planType: 'CORE', scratchPacks: [], unlimitedScratches: { isActive: true, validUntil: new Date(Date.now() + daysLeft * DAY - 60000) } });
  return _id;
}
const PACKS = /scratch pack|scratch package|purchase scratch|buy scratch|₹\d/i;

// Two jobs do this (one of them runs, whichever the cron service calls): both must say the same.
describe.each([['scratchExpiryCron', scratchExpiryCronJob], ['checkScratchExpiry', checkScratchExpiry]])('%s', (_, job) => {
  it.each([15, 7, 3, 1])('%d days before: an alert and an email, with when they can renew', async (days) => {
    const id = await retailer(days);
    await job();
    const [alert] = await Notification.find({ ownerId: id }).lean();
    expect(alert).toMatchObject({ type: 'scratch_expiry_warning', actionUrl: '/subscription', actionText: 'View Subscription', message: expect.stringContaining('You can renew your plan as soon as they end.') });
    const { html } = mockSend.mock.calls[0][0];
    expect(html).toContain('href="https://app.test/subscription"');
    expect(html).toContain('Asha &lt;b&gt;');
    expect(html + alert.message).not.toMatch(PACKS);
  });

  it('once they are over: Renew Plan', async () => {
    const id = await retailer(-1);
    await job();
    const [alert] = await Notification.find({ ownerId: id }).lean();
    expect(alert).toMatchObject({ type: 'scratch_expired', severity: 'critical', actionUrl: '/subscription', actionText: 'Renew Plan', message: 'Your 365 days of unlimited scratch cards have ended. Renew your plan to continue.' });
    const { html } = mockSend.mock.calls[0][0];
    expect(html).toMatch(/href="https:\/\/app\.test\/subscription"[^>]*>Renew Plan</);
    expect(html).not.toMatch(PACKS);
    expect(html).not.toContain('support@scratchx.app');
  });
});

it('creating a campaign without days left asks to renew', async () => {
  const id = await retailer(-1);
  expect(await checkScratchEntitlement(id)).toMatchObject({ allowed: false, actionUrl: '/subscription', actionRequired: 'renew_plan', message: expect.stringContaining('Renew your plan') });
});

it('nothing links to the old packs page any more, and the page itself leads to the Subscription page', () => {
  const files = (dir) => fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  const linking = ['app', 'components', 'lib', 'hooks'].flatMap(files).filter((f) => /["'`}]\/billing\/scratch-packs/.test(fs.readFileSync(f, 'utf8')));
  expect(linking).toEqual([]);
  require('@/app/(dashboard)/billing/scratch-packs/page').default();
  expect(require('next/navigation').redirect).toHaveBeenCalledWith('/subscription');
});
