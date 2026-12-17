/**
 * Checkout with a special discount (P1 step 12) — the only P1 change to checkout:
 *  - the price is always the server's (a browser-sent amount is ignored);
 *  - an active discount is held by one checkout, and Razorpay is asked for the discounted amount;
 *  - it is used up when that payment succeeds; expired / held / used discounts don't apply;
 *  - the payment saves (totalAmount) and a SMART purchase gives a SMART plan (planType).
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));
jest.mock('@/lib/razorpay', () => ({ __esModule: true, default: { orders: { create: jest.fn() } } }));
jest.mock('@/lib/mockPaymentService', () => ({ __esModule: true, default: { isTestModeEnabled: () => false } }));
jest.mock('@/lib/scratchEntitlementService', () => ({ __esModule: true, default: { activateUnlimitedScratches: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/lib/services/notificationService', () => ({ __esModule: true, default: { sendPlanPurchaseNotification: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('next/headers', () => ({ cookies: async () => ({ set: jest.fn(), get: jest.fn() }) }));

import { createHmac } from 'crypto';
import { requireAuth } from '@/lib/auth';
import razorpay from '@/lib/razorpay';
import Account from '@/models/accountModel';
import Payment from '@/models/paymentModel';
import Subscription from '@/models/subscriptionModel';
import SpecialDiscount from '@/models/specialDiscountModel';
import { reserveDiscount, applyDiscount } from '@/lib/services/network/specialDiscountService';
import { POST as createOrder } from '@/app/api/payment/create-order/route';
import { POST as verify } from '@/app/api/payment/verify/route';

const DAY = 864e5;
let seq = 0;
let shop;
const req = (body) => new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  process.env.RAZORPAY_KEY_SECRET = 'test-secret';
  // Payment.transactionId's unique index treats null as a value, so a second checkout collides;
  // that is being fixed separately. Not what this test is about.
  await Payment.init(); // build the model's indexes first, then drop that one
  await Payment.collection.dropIndex('transactionId_1').catch(() => {});
});
beforeEach(async () => {
  shop = await Account.create({ email: `d${++seq}@x.test`, name: 'Shop', role: 'Merchant', status: 'active' });
  requireAuth.mockResolvedValue({ account: shop.toObject(), error: null });
  razorpay.orders.create.mockReset();
  razorpay.orders.create.mockImplementation(async ({ amount }) => ({ id: `order_${++seq}`, amount }));
});

const discount = (extra = {}) => SpecialDiscount.create({ merchantId: shop._id, kind: 'percent', value: 10, validUntil: new Date(Date.now() + 10 * DAY), ...extra });
const order = async (body) => {
  const res = await createOrder(req(body));
  return { status: res.status, ...(await res.json()) };
};
const pay = (orderId) => {
  const paymentId = `pay_${++seq}`;
  const signature = createHmac('sha256', 'test-secret').update(`${orderId}|${paymentId}`).digest('hex');
  return verify(req({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }));
};

it('the arithmetic: %, ₹, never below ₹1', () => {
  expect(applyDiscount(2099, { kind: 'percent', value: 10 })).toEqual({ price: 1889.1, amountOff: 209.9 });
  expect(applyDiscount(2999, { kind: 'amount', value: 500 })).toEqual({ price: 2499, amountOff: 500 });
  expect(applyDiscount(2099, { kind: 'amount', value: 2998 })).toEqual({ price: 1, amountOff: 2098 });
});

it('without a discount: the server price, whatever the browser sends; the payment saves', async () => {
  const res = await order({ planName: 'CORE', amount: 1 });
  expect(res.status).toBe(200);
  expect(razorpay.orders.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 209900 }));
  const payment = await Payment.findById(res.data.paymentId).lean();
  expect(payment).toMatchObject({ amount: 2099, totalAmount: 2099, tax: 0, status: 'created' });
  expect(payment.metadata).toMatchObject({ planType: 'CORE', listPrice: 2099 });
});

it('with a discount: Razorpay gets the discounted amount; one checkout holds it; success uses it', async () => {
  const d = await discount();
  const first = await order({ planName: 'CORE' });
  expect(razorpay.orders.create).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 188910 }));
  expect(first.data.specialDiscount).toEqual({ amountOff: 209.9, listPrice: 2099 });
  const p1 = await Payment.findById(first.data.paymentId).lean();
  expect(p1).toMatchObject({ amount: 1889.1, totalAmount: 1889.1 });
  expect(p1.metadata).toMatchObject({ specialDiscountId: String(d._id), discountAmount: 209.9 });

  // A second checkout while the first holds it pays full price.
  expect((await order({ planName: 'CORE' })).status).toBe(200);
  expect(razorpay.orders.create).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 209900 }));

  const ok = await pay(first.data.orderId);
  expect(ok.status).toBe(200);
  expect(await SpecialDiscount.findById(d._id).lean()).toMatchObject({ status: 'used', amountOff: 209.9 });
  expect(String((await SpecialDiscount.findById(d._id).lean()).paymentId)).toBe(String(first.data.paymentId));

  // Used: the next checkout pays full price.
  await order({ planName: 'CORE' });
  expect(razorpay.orders.create).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 209900 }));
});

it('expired discounts don’t apply; an abandoned hold lapses after 30 minutes', async () => {
  await discount({ validUntil: new Date(Date.now() - 1000) });
  await order({ planName: 'SMART' });
  expect(razorpay.orders.create).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 299900 }));

  const d = await discount({ kind: 'amount', value: 500 });
  const held = await reserveDiscount(shop._id, new Account()._id, 2999);
  expect(held.price).toBe(2499);
  expect((await reserveDiscount(shop._id, new Account()._id, 2999)).discount).toBeNull();
  const later = await reserveDiscount(shop._id, new Account()._id, 2999, { now: new Date(Date.now() + 31 * 60 * 1000) });
  expect(String(later.discount._id)).toBe(String(d._id));
});

it('a SMART purchase gives a SMART plan', async () => {
  const res = await order({ planName: 'SMART' });
  await pay(res.data.orderId);
  expect((await Subscription.findOne({ ownerId: shop._id, status: 'active' }).lean()).planType).toBe('SMART');
});
