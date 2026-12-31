/** Buying and renewing a plan: the right price, the right account, never twice for the same days. */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/razorpay', () => ({ __esModule: true, default: { orders: { create: jest.fn(async (o) => ({ id: `order_${Math.random()}`, ...o })) } } }));
jest.mock('@/lib/services/notificationService', () => ({ __esModule: true, default: { sendPlanPurchaseNotification: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ set: jest.fn() })) }));

import crypto from 'crypto';
import mongoose from 'mongoose';
import razorpay from '@/lib/razorpay';
import mockPaymentService from '@/lib/mockPaymentService';
import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Payment from '@/models/paymentModel';
import Subscription from '@/models/subscriptionModel';
import SubscriptionPlan from '@/models/subscriptionPlanModel';
import { GET as listPlans } from '@/app/api/subscription/plans/route';
import { GET as getStatus } from '@/app/api/subscription/status/route';
import { POST as activate } from '@/app/api/subscription/activate/route';
import { POST as verify } from '@/app/api/payment/verify/route';

const DAY = 86400000;
const oid = () => new mongoose.Types.ObjectId();
const post = (body) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const order = async (planId) => json(await activate(post({ planId })));
const pay = async (orderId) =>
  json(await verify(post({
    razorpay_order_id: orderId,
    razorpay_payment_id: 'pay_1',
    razorpay_signature: crypto.createHmac('sha256', 'test-secret').update(`${orderId}|pay_1`).digest('hex'),
  })));

let secret;
beforeEach(() => {
  secret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_SECRET = 'test-secret';
  jest.spyOn(mockPaymentService, 'isTestModeEnabled').mockReturnValue(false);
  razorpay.orders.create.mockClear();
});
afterEach(() => {
  if (secret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = secret;
  mockPaymentService.isTestModeEnabled.mockRestore();
});

async function retailer({ planType, endsInDays, packs = [], role = 'Merchant' }) {
  const _id = oid();
  await Account.collection.insertOne({ _id, role, email: `${_id}@b.test`, name: 'A' });
  if (planType) {
    const validUntil = new Date(Date.now() + endsInDays * DAY);
    await Subscription.collection.insertOne({ ownerId: _id, merchantId: _id, ownerType: 'merchant', status: 'active', billingCycle: 'one-time', planType, planId: null, purchaseDate: new Date(validUntil - 365 * DAY), unlimitedScratches: { isActive: endsInDays > 0, validUntil }, scratchPacks: packs });
  }
  requireAuth.mockResolvedValue({ account: { _id, role, email: 'a@b.test', name: 'A' }, error: null });
  return _id;
}

it.each([['not saved in the database', null], ['saved with monthly and annual prices', { monthly: 1500, annual: 16200 }], ['saved with another price', { base: 10, withGST: 12 }]])(
  'charges the price shown on the plan pages, with plans %s',
  async (_, price) => {
    if (price) await SubscriptionPlan.collection.insertMany(['Core', 'Smart'].map((name) => ({ name, isActive: true, price, limits: {}, features: {} })));
    await retailer({});
    const shown = (await json(await listPlans())).data;
    expect(shown.map((p) => p.price.withGST)).toEqual([2477, 3539]);
    for (const plan of shown) {
      const made = await order(plan._id);
      expect(made).toMatchObject({ status: 200, data: { amount: plan.price.withGST * 100 } });
      expect(razorpay.orders.create.mock.calls.at(-1)[0].amount).toBe(plan.price.withGST * 100);
      const saved = await Payment.findOne({ gatewayOrderId: made.data.orderId }).lean();
      expect(saved).toMatchObject({ amount: plan.price.base, totalAmount: plan.price.withGST, metadata: { planType: plan.planType } });
      expect(Boolean(saved.planId)).toBe(Boolean(price));
    }
  },
);

it.each(['CORE', 'SMART'])('an ended %s plan is renewed for 365 days, keeping scratches left in packs', async (planType) => {
  const id = await retailer({ planType, endsInDays: -3, packs: [{ quantity: 1000, consumed: 400, remaining: 600 }, { quantity: 1000, consumed: 1000, remaining: 0 }] });
  expect(await json(await getStatus())).toMatchObject({ hasActivePlan: true, unlimitedScratches: false });

  const made = await order(`plan_${planType.toLowerCase()}`);
  expect(made.status).toBe(200);
  expect(await json(await getStatus())).toMatchObject({ unlimitedScratches: false }); // nothing before the payment
  expect(await pay(made.data.orderId)).toMatchObject({ status: 200, subscription: { planType, status: 'active' } });

  expect(await json(await getStatus())).toMatchObject({ hasActivePlan: true, unlimitedScratches: true, remainingDays: 365, scratchPacksRemaining: 600 });
  expect(await Subscription.countDocuments({ ownerId: id, status: 'active' })).toBe(1);
});

it('refuses to take money for a plan that is still running, but Core can move up to Smart', async () => {
  await retailer({ planType: 'CORE', endsInDays: 40 });
  expect(await order('plan_core')).toMatchObject({ status: 409, error: expect.stringMatching(/^Your Core plan is active until \d+ \w+ \d{4}\. You can renew it after that\.$/) });
  expect(razorpay.orders.create).not.toHaveBeenCalled();
  expect((await order('plan_smart')).status).toBe(200);
});

it('only the account owner can pay', async () => {
  await retailer({ role: 'Manager' });
  expect(await order('plan_smart')).toMatchObject({ status: 403, error: 'Only the account owner can buy or renew a plan.' });
  expect(await Payment.countDocuments()).toBe(0);
  expect(razorpay.orders.create).not.toHaveBeenCalled();
});

it('an unknown plan is not sold', async () => {
  await retailer({});
  expect((await order('plan_gold')).status).toBe(404);
});
