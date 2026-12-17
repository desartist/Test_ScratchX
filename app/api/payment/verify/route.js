import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Payment from "@/models/paymentModel";
import Subscription from "@/models/subscriptionModel";
import Account from "@/models/accountModel";
import scratchEntitlementService from "@/lib/scratchEntitlementService";
import notificationService from "@/lib/services/notificationService";
import mockPaymentService from "@/lib/mockPaymentService";
import { recordPlanPaymentCommissions } from "@/lib/services/network/commissionLedger";
import { consumeDiscount } from "@/lib/services/network/specialDiscountService";
import { createHmac } from "crypto";
import { cookies } from "next/headers";
import { authCookieOptions } from '@/lib/authCookieOptions';

/**
 * POST /api/payment/verify
 *
 * Called by the frontend after Razorpay checkout completes.
 * Verifies the payment signature, activates the subscription, then records commission
 * (lib/services/network/commissionLedger.js) — last, and never able to fail the payment.
 *
 * Body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 */
export async function POST(request) {
  try {
    await connectDB();
    const { account, error } = await requireAuth();
    if (error) return error;

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = await request.json();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return Response.json(
        { success: false, error: "Missing Razorpay payment fields" },
        { status: 400 },
      );
    }

    // — Verify HMAC signature —
    // Razorpay signs: order_id + "|" + payment_id with key_secret
    let isSignatureValid = false;

    if (mockPaymentService.isTestModeEnabled()) {
      // For mock payments, use mock signature generation
      const mockSignature = mockPaymentService.generateSignature(razorpay_order_id, razorpay_payment_id);
      isSignatureValid = mockSignature === razorpay_signature;
      if (isSignatureValid) {
        console.log('✓ Mock payment signature verified (TEST MODE)');
      }
    } else {
      // For real payments, use actual Razorpay verification
      const expectedSignature = createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest("hex");
      isSignatureValid = expectedSignature === razorpay_signature;
    }

    if (!isSignatureValid) {
      console.error("[Payment Verify] Invalid signature for order:", razorpay_order_id);
      return Response.json(
        { success: false, error: "Invalid payment signature" },
        { status: 400 },
      );
    }

    // — Find and update the Payment record —
    const payment = await Payment.findOneAndUpdate(
      { gatewayOrderId: razorpay_order_id, merchantId: account._id },
      {
        status: "success",
        gatewayPaymentId: razorpay_payment_id,
        gatewaySignature: razorpay_signature,
      },
      { new: true },
    );

    if (!payment) {
      console.error("[Payment Verify] Payment record not found for order:", razorpay_order_id);
      return Response.json(
        { success: false, error: "Payment record not found" },
        { status: 404 },
      );
    }

    // — Create subscription for one-time lifetime plan —
    const now = new Date();

    // Determine plan type from plan metadata or default to CORE
    const planType = payment.metadata?.planType || "CORE";

    // Validate planType is valid
    if (!["CORE", "SMART"].includes(planType)) {
      console.error("[Payment Verify] Invalid planType:", planType);
      return Response.json(
        { success: false, error: "Invalid plan type" },
        { status: 400 },
      );
    }

    // Cancel any existing subscriptions
    await Subscription.updateMany(
      { merchantId: account._id },
      { status: "cancelled" }
    );

    // Create new subscription (lifetime - no end date)
    const subscription = new Subscription({
      ownerId: account._id,
      ownerType: "merchant",
      merchantId: account._id,
      planId: payment.planId,
      planType: planType,
      status: "active",
      billingCycle: "one-time",
      purchaseDate: now,
    });

    await subscription.save();

    // Link subscription to payment
    await Payment.findByIdAndUpdate(payment._id, { subscriptionId: subscription._id });

    // Activate unlimited scratches for 365 days (yearly)
    await scratchEntitlementService.activateUnlimitedScratches(subscription._id);

    // Update account with subscription info
    await Account.findByIdAndUpdate(
      account._id,
      {
        activePlan: planType,
        subscriptionId: subscription._id,
        planPurchaseDate: now,
      },
      { new: true }
    );

    // Send plan purchase notification (email + in-app)
    // Non-blocking - don't throw if notification fails
    notificationService.sendPlanPurchaseNotification(
      account._id,
      "merchant",
      { planType }
    ).catch((error) => console.error("[Payment Verify] Notification error:", error));

    console.log(`✓ [Payment Verified] ${planType} plan activated for merchant ${account._id.toString()}`);

    // Update merchantHasSub cookie so middleware immediately allows access
    try {
      const cookieStore = await cookies();
      cookieStore.set('merchantHasSub', '1', authCookieOptions({ httpOnly: false }));
    } catch (_) {}

    // — A special discount this checkout held is now used (single use). Never fails the payment.
    try {
      await consumeDiscount(payment);
    } catch (discountError) {
      console.error("[Payment Verify] Discount not marked used:", discountError);
    }

    // — Commission (direct + Super Distributor override). The retailer's plan is already
    // active, so a problem here is logged, never returned: the backfill can write it later.
    try {
      await recordPlanPaymentCommissions(payment._id);
    } catch (commissionError) {
      console.error("[Payment Verify] Commission not recorded (plan is active):", commissionError);
    }

    return Response.json(
      {
        success: true,
        subscription: {
          _id: subscription._id,
          planType: subscription.planType,
          status: subscription.status,
          purchaseDate: subscription.purchaseDate,
          lifetime: true,
        },
        payment: {
          _id: payment._id,
          status: payment.status,
          totalAmount: payment.totalAmount,
        },
      },
      { status: 200 },
    );
  } catch (err) {
    console.error("Payment verify error:", err);
    return Response.json({ success: false, error: "Verification failed" }, { status: 500 });
  }
}
