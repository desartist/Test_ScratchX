/** npm run lucky-draw:reset — removes a retailer's Lucky Draw data from a test database, and only that. */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { createCampaign, createEntry, createOpenDraw, newId } from '../../helpers/luckyDrawFixtures';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-reset-'));
let host;
beforeAll(async () => {
  host = `mongodb://${mongoose.connection.host}:${mongoose.connection.port}`;
  await mongoose.disconnect();
  await mongoose.connect(`${host}/`, { dbName: 'reset_test' });
});
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

const run = (args = [], database = 'reset_test') =>
  new Promise((resolve) => execFile('node', ['scripts/lucky-draw-reset.mjs', ...args], { env: { ...process.env, HOME: home, MONGODB_URI: `${host}/${database}`, DB_URL: '' } }, (error, out, err) => resolve({ code: error?.code || 0, out: out + err })));
const at = (name) => mongoose.connection.collection(name);
const NAMES = ['luckydrawcampaigns', 'luckydraws', 'luckydrawentries', 'luckydrawactivations', 'luckydrawcreditlots', 'luckydrawledgers', 'notifications', 'accountcodes'];
const counts = async (filter = {}) => Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await at(n).countDocuments(filter)])));

async function shop(email) {
  const merchantId = newId();
  await at('accounts').insertOne({ _id: merchantId, email, role: 'Merchant', name: email });
  const c = await createCampaign({ merchantId, name: `Draw of ${email}` });
  await createEntry(c, await createOpenDraw(c));
  await at('luckydrawactivations').insertOne({ merchantId });
  await at('luckydrawcreditlots').insertOne({ merchantId, source: email });
  await at('luckydrawledgers').insertOne({ merchantId, type: 'granted' });
  await at('notifications').insertMany([{ ownerId: merchantId, type: 'lucky_draw' }, { ownerId: merchantId, type: 'system_alert' }]);
  await at('accountcodes').insertMany([{ accountId: merchantId, purpose: 'lucky_draw_activation' }, { accountId: merchantId, purpose: 'phone_change' }]);
  await at('subscriptions').insertOne({ ownerId: merchantId, status: 'active', planType: 'SMART', purchaseDate: new Date('2026-12-01') });
  await at('luckydrawoffers').insertOne({ version: Math.random() });
  return merchantId;
}

it('only shows until told to delete, and refuses any database that is not a test one', async () => {
  await shop('a@t.test');
  const before = await counts();
  const look = await run();
  expect(look.code).toBe(0);
  expect(look.out).toMatch(/a@t\.test>: 1 draws, 1 entries, add-on activated, plan SMART since 1 Dec 2026/);
  expect(look.out).toContain('Nothing was deleted');
  expect(await run(['--apply'])).toMatchObject({ code: 1, out: expect.stringContaining('Say whose data to delete') });
  expect(await run(['--email', 'nobody@t.test', '--apply'])).toMatchObject({ code: 1, out: expect.stringContaining('No retailer has the email') });
  for (const live of ['scratchx_pro', 'scratchx', 'admin']) expect(await run(['--all', '--apply'], live)).toMatchObject({ code: 1, out: expect.stringContaining('Refused') });
  expect(await counts()).toEqual(before);
}, 60000);

it('deletes one retailer’s Lucky Draw data, keeps everything else, and can put it back', async () => {
  const mine = await shop('b@t.test');
  await shop('c@t.test');
  const before = await counts();
  const done = await run(['--email', 'B@t.test', '--apply']);
  expect(done.code).toBe(0);
  const left = await counts();
  for (const n of ['luckydrawcampaigns', 'luckydraws', 'luckydrawentries', 'luckydrawactivations', 'luckydrawcreditlots', 'luckydrawledgers', 'notifications', 'accountcodes']) expect([n, left[n]]).toEqual([n, before[n] - 1]);
  expect(await at('luckydrawcampaigns').countDocuments({ merchantId: mine })).toBe(0);
  expect(await at('accounts').countDocuments({ email: 'b@t.test' })).toBe(1);
  expect(await at('subscriptions').countDocuments({ ownerId: mine })).toBe(1);
  expect(await at('luckydrawoffers').countDocuments()).toBeGreaterThan(0);

  const file = done.out.match(/Backup saved: (.*\.json)/)[1];
  expect(file.startsWith(home)).toBe(true);
  expect((await run(['--restore', file])).code).toBe(0);
  expect(await counts()).toEqual(before);
  const back = await at('luckydrawcampaigns').findOne({ merchantId: mine });
  expect(back.endDate).toBeInstanceOf(Date);
}, 60000);

it('--all empties it for everyone', async () => {
  await shop('d@t.test');
  expect((await run(['--all', '--apply'])).code).toBe(0);
  const left = await counts();
  for (const n of NAMES.slice(0, 6)) expect([n, left[n]]).toEqual([n, 0]);
  expect(await at('accounts').countDocuments()).toBeGreaterThan(0);
}, 60000);
