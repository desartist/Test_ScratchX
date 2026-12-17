/**
 * Special discounts at checkout (docs/super-distributor.md, P1 step 12).
 *
 * payment/create-order calls reserveDiscount() with the SERVER's plan price: if the retailer has
 * an active, unexpired discount that no other checkout holds (or whose hold is over 30 minutes
 * old), it is held for this payment and the discounted price is returned. The final price is
 * never below ₹1. payment/verify calls consumeDiscount() when the payment succeeds: the discount
 * becomes "used" (single use). An abandoned checkout's hold simply lapses.
 */
import SpecialDiscount from '@/models/specialDiscountModel';

const HOLD_MS = 30 * 60 * 1000;
const round2 = (n) => Math.round(n * 100) / 100;

/** The price after a discount (never below ₹1) and the ₹ taken off. */
export function applyDiscount(price, discount) {
  if (!discount) return { price, amountOff: 0 };
  const off = discount.kind === 'percent' ? (price * discount.value) / 100 : discount.value;
  const finalPrice = Math.max(1, round2(price - off));
  return { price: finalPrice, amountOff: round2(price - finalPrice) };
}

/**
 * Holds the retailer's usable discount for `paymentId`; returns { discount, price, amountOff }
 * (discount null and the full price when there is none).
 */
export async function reserveDiscount(merchantId, paymentId, price, { now = new Date() } = {}) {
  const discount = await SpecialDiscount.findOneAndUpdate(
    {
      merchantId,
      status: 'active',
      validUntil: { $gt: now },
      $or: [{ reservedPaymentId: null }, { reservedAt: { $lt: new Date(now.getTime() - HOLD_MS) } }],
    },
    { $set: { reservedPaymentId: paymentId, reservedAt: now } },
    { new: true, sort: { createdAt: 1 } }
  ).lean();
  if (!discount) return { discount: null, price, amountOff: 0 };
  return { discount, ...applyDiscount(price, discount) };
}

/** The payment held the discount and succeeded: it is used. Safe to call more than once. */
export async function consumeDiscount(payment, { now = new Date() } = {}) {
  const id = payment?.metadata?.specialDiscountId;
  if (!id) return null;
  return SpecialDiscount.findOneAndUpdate(
    { _id: id, status: 'active', reservedPaymentId: payment._id },
    { $set: { status: 'used', usedAt: now, paymentId: payment._id, amountOff: payment.metadata?.discountAmount ?? null } },
    { new: true }
  ).lean();
}

/** A retailer's discount that a request may not duplicate. */
export function activeDiscountFor(merchantId, { now = new Date(), session } = {}) {
  return SpecialDiscount.findOne({ merchantId, status: 'active', validUntil: { $gt: now } }).session(session || null).lean();
}
