/**
 * Security fixes found while planning P1 (docs/super-distributor.md, P1 step 0):
 *  - notification delete / mark-read only touch the caller's own notification;
 *  - the scratch-expiry cron refuses when CRON_SECRET is unset, and needs the exact secret;
 *  - the email-reminders cron needs the exact secret (not a header that merely contains it),
 *    and its ?token= GET is gone.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/crons/scratchExpiryCron', () => ({ scratchExpiryCronJob: jest.fn().mockResolvedValue({ ran: true }) }));
jest.mock('@/lib/crons/emailReminders', () => ({ runEmailRemindersCron: jest.fn().mockResolvedValue({ success: true, totalSent: 0, trialReminders: 0, quotaWarnings: 0 }) }));

import mongoose from 'mongoose';
import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Notification from '@/models/notificationModel';
import { DELETE as deleteNotification } from '@/app/api/notifications/[id]/route';
import { POST as readNotification } from '@/app/api/notifications/[id]/read/route';
import { GET as scratchExpiryCron } from '@/app/api/crons/scratch-expiry/route';
import * as emailReminders from '@/app/api/cron/email-reminders/route';
import { scratchExpiryCronJob } from '@/lib/crons/scratchExpiryCron';
import { runEmailRemindersCron } from '@/lib/crons/emailReminders';
import { secretMatches } from '@/lib/cronAuth';

const params = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const req = (headers = {}) => new Request('http://localhost/x', { method: 'POST', headers });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });

describe('notifications', () => {
  let alice;
  let bob;
  let mine;
  beforeEach(async () => {
    requireAuth.mockReset();
    alice = await Account.create({ email: 'alice@x.test', role: 'Merchant', status: 'active' });
    bob = await Account.create({ email: 'bob@x.test', role: 'Merchant', status: 'active' });
    mine = await Notification.create({ ownerId: alice._id, ownerType: 'merchant', type: 'other', title: 't', message: 'm' });
  });

  it('needs sign-in', async () => {
    requireAuth.mockResolvedValue({ account: null, error: Response.json({}, { status: 401 }) });
    expect((await deleteNotification(req(), params(mine._id))).status).toBe(401);
    expect((await readNotification(req(), params(mine._id))).status).toBe(401);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it('can’t touch someone else’s notification (404), only your own', async () => {
    signInAs(bob);
    expect((await readNotification(req(), params(mine._id))).status).toBe(404);
    expect((await deleteNotification(req(), params(mine._id))).status).toBe(404);
    expect(await Notification.findById(mine._id)).toMatchObject({ read: false });

    signInAs(alice);
    expect((await readNotification(req(), params(mine._id))).status).toBe(200);
    expect((await Notification.findById(mine._id)).read).toBe(true);
    expect((await deleteNotification(req(), params(mine._id))).status).toBe(200);
    expect(await Notification.countDocuments()).toBe(0);
  });

  it('answers 404 for a bad or unknown id', async () => {
    signInAs(alice);
    expect((await deleteNotification(req(), params('nope'))).status).toBe(404);
    expect((await readNotification(req(), params(new mongoose.Types.ObjectId()))).status).toBe(404);
  });
});

describe('cron secrets', () => {
  const saved = { CRON_SECRET: process.env.CRON_SECRET, CRON_SECRET_TOKEN: process.env.CRON_SECRET_TOKEN };
  const restore = (k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  afterEach(() => {
    restore('CRON_SECRET');
    restore('CRON_SECRET_TOKEN');
    jest.clearAllMocks();
  });

  it('secretMatches is exact and fails closed', () => {
    expect(secretMatches('abc', 'abc')).toBe(true);
    expect(secretMatches('xabcx', 'abc')).toBe(false);
    expect(secretMatches('abc', '')).toBe(false);
    expect(secretMatches('', 'abc')).toBe(false);
  });

  it('scratch-expiry refuses with no CRON_SECRET configured (it used to run)', async () => {
    delete process.env.CRON_SECRET;
    const res = await scratchExpiryCron(new Request('http://localhost/x'));
    expect(res.status).toBe(500);
    expect(scratchExpiryCronJob).not.toHaveBeenCalled();
  });

  it('scratch-expiry needs exactly "Bearer <secret>"', async () => {
    process.env.CRON_SECRET = 's3cret';
    expect((await scratchExpiryCron(new Request('http://localhost/x', { headers: { authorization: 'Bearer wrong' } }))).status).toBe(401);
    expect((await scratchExpiryCron(new Request('http://localhost/x', { headers: { authorization: 'Bearer s3cret' } }))).status).toBe(200);
    expect(scratchExpiryCronJob).toHaveBeenCalledTimes(1);
  });

  it('email-reminders needs the exact secret, not a header containing it', async () => {
    process.env.CRON_SECRET_TOKEN = 'tok3n';
    expect((await emailReminders.POST(req({ authorization: 'Bearer xx-tok3n-xx' }))).status).toBe(401);
    expect((await emailReminders.POST(req({ authorization: 'tok3n' }))).status).toBe(401);
    expect(runEmailRemindersCron).not.toHaveBeenCalled();
    expect((await emailReminders.POST(req({ authorization: 'Bearer tok3n' }))).status).toBe(200);
  });

  it('email-reminders has no ?token= GET any more', () => {
    expect(emailReminders.GET).toBeUndefined();
  });
});
