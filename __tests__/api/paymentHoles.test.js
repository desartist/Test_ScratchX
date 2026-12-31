/**
 * A plan, a scratch pack or distributor licences are never given without a verified payment, and one
 * payment gives one plan, once.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/razorpay', () => ({ __esModule: true, default: { orders: { create: jest.fn(async (o) => ({ id: `order_${Math.random()}`, ...o })) } } }));
jest.mock('@/lib/services/notificationService', () => ({ __esModule: true, default: { sendPlanPurchaseNotification: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/lib/services/distributor', () => ({ purchaseService: { confirmPayment: jest.fn(), cancelOrder: jest.fn() } }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ set: jest.fn() })) }));

import crypto from 'crypto';
import mongoose from 'mongoose';
import razorpay from '@/lib/razorpay';
import mockPaymentService from '@/lib/mockPaymentService';
import { requireAuth } from '@/lib/auth';
import { purchaseService } from '@/lib/services/distributor';
import Account from '@/models/accountModel';
import Payment from '@/models/paymentModel';
import Subscription from '@/models/subscriptionModel';
import SubscriptionPlan from '@/models/subscriptionPlanModel';
import { POST as purchasePlan } from '@/app/api/subscription/purchase/route';
import { POST as activatePlan } from '@/app/api/billing/activate-plan/route';
import { POST as purchasePack } from '@/app/api/scratches/purchase-pack/route';
import { POST as purchaseScratchPack } from '@/app/api/billing/purchase-scratch-pack/route';
import { POST as createOrder } from '@/app/api/payment/create-order/route';
import { POST as verify } from '@/app/api/payment/verify/route';
import { POST as distributorOrder } from '@/app/api/distributor/orders/[orderId]/route';

const oid = () => new mongoose.Types.ObjectId();
const post = (body) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

let secret;
let testMode;
beforeEach(() => {
  secret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_SECRET = 'test-secret';
  testMode = jest.spyOn(mockPaymentService, 'isTestModeEnabled').mockReturnValue(false);
});
afterEach(() => {
  if (secret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = secret;
  testMode.mockRestore();
});

async function merchant(sub = null) {
  const _id = oid();
  await Account.collection.insertOne({ _id, role: 'Merchant', email: `${_id}@b.test`, name: 'A' });
  if (sub) await Subscription.collection.insertOne({ ownerId: _id, merchantId: _id, ownerType: 'merchant', billingCycle: 'one-time', planType: 'CORE', unlimitedScratches: {}, scratchPacks: [], ...sub });
  requireAuth.mockResolvedValue({ account: { _id, role: 'Merchant', email: 'a@b.test', name: 'A' }, error: null });
  return _id;
}

it('no address activates a plan or adds scratches without a payment', async () => {
  const smart = { _id: oid(), name: 'Smart', displayName: 'Smart', isActive: true, price: { monthly: 1, annual: 1 }, limits: {}, features: {} };
  await SubscriptionPlan.collection.insertOne(smart);
  for (const status of ['active', 'cancelled', 'expired']) {
    const id = await merchant({ status, planId: null });
    const before = await Subscription.find({ ownerId: id }).lean();
    for (const [route, body] of [[purchasePlan, { planId: String(smart._id) }], [activatePlan, { planId: String(smart._id) }], [purchasePack, { packQuantity: 1000 }], [purchaseScratchPack, { packId: String(oid()), quantity: 1000 }]]) {
      expect(await json(await route(post(body)))).toMatchObject({ status: 410, success: false, code: 'PAYMENT_REQUIRED' });
    }
    expect(await Subscription.find({ ownerId: id }).lean()).toEqual(before);
  }
});

it('a distributor can not mark an order as paid, but can still cancel it', async () => {
  requireAuth.mockResolvedValue({ account: { _id: oid(), role: 'Distributor' }, error: null });
  const params = { params: { orderId: String(oid()) } };
  expect(await json(await distributorOrder(post({ action: 'confirm', paymentReference: 'PAY_DEMO_1' }), params))).toMatchObject({ status: 410, code: 'PAYMENT_REQUIRED' });
  expect(purchaseService.confirmPayment).not.toHaveBeenCalled();
  purchaseService.cancelOrder.mockResolvedValue({ _id: oid(), orderStatus: 'cancelled' });
  expect((await distributorOrder(post({ action: 'cancel' }), params)).status).toBe(200);
});

it('an order is for our price, whatever amount the browser sends', async () => {
  await merchant();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await createOrder(post({ planName: 'SMART', amount: 1 }));
  expect(razorpay.orders.create.mock.calls.at(-1)[0].amount).toBe(2999 * 100);
  console.error.mockRestore();
});

describe('one payment, one plan', () => {
  const sign = (order, pay = 'pay_1', key = 'test-secret') => crypto.createHmac('sha256', key).update(`${order}|${pay}`).digest('hex');
  const confirm = async (order, signature = sign(order)) => json(await verify(post({ razorpay_order_id: order, razorpay_payment_id: 'pay_1', razorpay_signature: signature })));
  const paid = (merchantId, order, extra = {}) =>
    Payment.collection.insertOne({ merchantId, gatewayOrderId: order, status: 'created', amount: 2999, totalAmount: 3539, currency: 'INR', gatewaySignature: null, subscriptionId: null, transactionId: order, metadata: { planType: 'SMART' }, ...extra });
  const plans = (ownerId) => Subscription.find({ ownerId }).lean();

  it('activates once; the same payment again changes nothing', async () => {
    const id = await merchant();
    await paid(id, 'order_a');
    const first = await confirm('order_a');
    expect(first).toMatchObject({ status: 200, success: true, subscription: { planType: 'SMART', status: 'active' }, payment: { status: 'success' } });
    const [before] = await plans(id);
    expect(before.unlimitedScratches.isActive).toBe(true);

    for (let i = 0; i < 3; i += 1) expect(await confirm('order_a')).toMatchObject({ status: 200, alreadyProcessed: true, subscription: { _id: first.subscription._id, planType: 'SMART' } });
    expect(await plans(id)).toEqual([before]); // no new plan, and not a day more

    // Also not once that plan was cancelled: the answer says so, and nothing comes back to life.
    await Subscription.updateOne({ _id: before._id }, { $set: { status: 'cancelled' } });
    expect(await confirm('order_a')).toMatchObject({ alreadyProcessed: true, subscription: { status: 'cancelled' } });
    expect((await plans(id)).filter((s) => s.status === 'active')).toHaveLength(0);
  });

  it('pressed several times at once it still gives one plan', async () => {
    const id = await merchant();
    await paid(id, 'order_b');
    const all = await Promise.all(Array.from({ length: 6 }, () => confirm('order_b')));
    expect(all.filter((r) => r.status === 200 && !r.alreadyProcessed)).toHaveLength(1);
    for (const r of all) expect([200, 409]).toContain(r.status);
    expect(await plans(id)).toHaveLength(1);
  });

  it('works when Razorpay told us about the payment first, and for a second, new payment', async () => {
    const id = await merchant();
    await paid(id, 'order_c', { status: 'success' });
    expect(await confirm('order_c')).toMatchObject({ status: 200, subscription: { status: 'active' } });
    await paid(id, 'order_d');
    expect(await confirm('order_d')).toMatchObject({ status: 200, subscription: { status: 'active' } });
    expect((await plans(id)).filter((s) => s.status === 'active')).toHaveLength(1);
  });

  it('can be tried again when saving the plan failed', async () => {
    const id = await merchant();
    await paid(id, 'order_e');
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const broken = jest.spyOn(Subscription.prototype, 'save').mockRejectedValueOnce(new Error('db down'));
    expect((await confirm('order_e')).status).toBe(500);
    broken.mockRestore();
    errors.mockRestore();
    expect(await confirm('order_e')).toMatchObject({ status: 200, subscription: { status: 'active' } });
    expect(await plans(id)).toHaveLength(1);
  });

  it('refuses a wrong signature, a refunded payment and someone else\'s payment', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const owner = await merchant();
    await paid(owner, 'order_f');
    await paid(owner, 'order_g', { status: 'refunded' });
    expect((await confirm('order_f', sign('order_f', 'pay_1', 'other-key'))).status).toBe(400);
    expect((await confirm('order_g')).status).toBe(409);
    const other = await merchant();
    expect((await confirm('order_f')).status).toBe(404);
    errors.mockRestore();
    for (const id of [owner, other]) expect(await plans(id)).toHaveLength(0);
  });
});
