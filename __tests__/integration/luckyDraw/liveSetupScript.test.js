/** npm run lucky-draw:live-setup — prepares the live database, and leaves the scratch card rewards alone. */
import { execFile } from 'child_process';
import mongoose from 'mongoose';
import { checkPlanAccess } from '../../../lib/subscriptionAccessGuard';
import Subscription from '../../../models/subscriptionModel';
import '../../../models/subscriptionPlanModel';

jest.mock('../../../lib/connectDB', () => ({ __esModule: true, connectDB: jest.fn(), default: jest.fn() }));

let host;
beforeAll(async () => {
  host = `mongodb://${mongoose.connection.host}:${mongoose.connection.port}`;
  await mongoose.disconnect();
  await mongoose.connect(`${host}/`, { dbName: 'live_setup_test', autoIndex: false, autoCreate: false });
});

const run = (args = []) =>
  new Promise((resolve) => execFile('node', ['--no-warnings', 'scripts/lucky-draw-live-setup.mjs', ...args], { env: { ...process.env, MONGODB_URI: `${host}/live_setup_test`, DB_URL: '' } }, (error, out, err) => resolve({ code: error?.code || 0, out: out + err })));
const at = (name) => mongoose.connection.collection(name);
const plan = (name) => at('subscriptionplans').findOne({ name });
const indexes = async (name) => Object.fromEntries((await at(name).indexes().catch(() => [])).map((i) => [i.name, i]));
const collections = async () => (await mongoose.connection.db.listCollections().toArray()).map((c) => c.name).sort();
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await at('subscriptionplans').insertMany([
    { name: 'Core', isActive: true, price: { monthly: 1111 }, limits: { maxStores: 1 }, features: { canCreateCampaign: true } },
    { name: 'Smart', isActive: true, price: { monthly: 2222 }, limits: { maxStores: 10 }, features: { canCreateCampaign: true } },
    { name: 'Custom', limits: {}, features: {} },
  ]);
  await at('scratchcardrecords').insertMany([{ n: 'old', createdAt: new Date(Date.now() - 90 * DAY) }, { n: 'new', createdAt: new Date() }]);
});

it('shows what is missing and changes nothing', async () => {
  const before = [await collections(), await at('subscriptionplans').find().toArray()];
  const { code, out } = await run();
  expect(code).toBe(0);
  expect(out).toContain('Database: live_setup_test');
  expect(out).toMatch(/~ Smart: features\.canUseLuckyDraw = true, limits\.maxLuckyDrawCampaigns = 3/);
  expect(out).toMatch(/! Custom: not Core or Smart, left alone/);
  expect(out).toMatch(/~ luckydrawcampaigns: \d+ to add .*one_active_draw/);
  expect(out).toMatch(/rule is off here.* 1 rewards are older/);
  expect(out).toContain('Nothing changed');
  expect([await collections(), await at('subscriptionplans').find().toArray()]).toEqual(before);
});

it('opens Lucky Draw to Smart only, adds the indexes, and never the 30-day delete rule', async () => {
  const merchantId = new mongoose.Types.ObjectId();
  await Subscription.collection.insertOne({ ownerType: 'merchant', ownerId: merchantId, status: 'active', planType: 'SMART', planId: (await plan('Smart'))._id });
  const allowed = async () => (await checkPlanAccess({ ownerType: 'merchant', ownerId: merchantId }, 'canUseLuckyDraw')).allowed;
  expect(await allowed()).toBe(false);

  const first = await run(['--apply']);
  expect(first.code).toBe(0);
  expect(await allowed()).toBe(true);
  expect(await plan('Smart')).toMatchObject({ price: { monthly: 2222 }, limits: { maxStores: 10, maxLuckyDrawCampaigns: 3 }, features: { canCreateCampaign: true, canUseLuckyDraw: true } });
  expect(await plan('Core')).toMatchObject({ price: { monthly: 1111 }, limits: { maxStores: 1, maxLuckyDrawCampaigns: 0 }, features: { canUseLuckyDraw: false } });
  expect((await plan('Custom')).features).toEqual({});

  expect((await indexes('luckydrawcampaigns')).one_active_draw.unique).toBe(true);
  expect((await indexes('luckydrawentries')).one_entry_per_customer.unique).toBe(true);
  expect((await indexes('luckydrawentries')).one_entry_per_qr.unique).toBe(true);
  expect((await indexes('luckydrawactivations')).merchantId_1.unique).toBe(true);
  expect((await indexes('customerparticipations')).campaign_id_1_reward_code_1.unique).toBe(true);
  expect(Object.keys(await indexes('scratchcardrecords'))).toEqual(['_id_']);
  expect(await at('scratchcardrecords').countDocuments()).toBe(2);

  const again = await run(['--apply']);
  expect(again.code).toBe(0);
  expect(again.out).not.toContain('✓');
  expect(again.out).not.toContain('✗');
});

it('keeps values set by hand, says when the delete rule is on already, and reports an index it can not add', async () => {
  await at('subscriptionplans').updateOne({ name: 'Smart' }, { $set: { 'features.canUseLuckyDraw': true, 'limits.maxLuckyDrawCampaigns': 0 } });
  await at('scratchcardrecords').createIndex({ createdAt: 1 }, { expireAfterSeconds: 2592000 });
  await at('customerparticipations').insertMany([1, 2].map(() => ({ campaign_id: 1, reward_code: 'SX-1' })));
  const { code, out } = await run(['--apply']);
  expect(code).toBe(1);
  expect((await plan('Smart')).limits.maxLuckyDrawCampaigns).toBe(0);
  expect(out).toMatch(/! Smart: already set .*not what this release expects/);
  expect(out).toMatch(/✗ customerparticipations: .*duplicate key/);
  expect(out).toMatch(/✓ luckydrawcampaigns/);
  expect(out).toMatch(/delete rule is ALREADY ON.*30 days/);
});
