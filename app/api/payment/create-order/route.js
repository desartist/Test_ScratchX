/**
 * POST /api/payment/create-order
 * Create a Razorpay order for subscription payment
 */

import { NextResponse } from "next/server";
import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Payment from "@/models/paymentModel";
import razorpay from "@/lib/razorpay";
import mockPaymentService from "@/lib/mockPaymentService";
import crypto from "crypto";
import mongoose from "mongoose";
import SpecialDiscount from "@/models/specialDiscountModel";
import { reserveDiscount } from "@/lib/services/network/specialDiscountService";
import { refuseSupervisor } from '@/lib/network/http';

// Hardcoded plans matching frontend
const HARDCODED_PLANS = {
  CORE: {
    id: "single-store",
    name: "Single Store",
    price: 2099,
    originalPrice: 2999,
  },
  SMART: {
    id: "multi-store",
    name: "Multi-Store",
    price: 2999,
    originalPrice: 4999,
  },
};

export async function POST(request) {
  try {
    await connectDB();

    // Authenticate user
    const { account, error: authError } = await requireAuth();
    if (authError) {
      return authError;
    }
    const supervisorRefused = refuseSupervisor(account);
    if (supervisorRefused) return supervisorRefused;

    // Parse request
    const body = await request.json();
    // Any "amount" sent by the browser is ignored: the price is always the server's (P1 step 12).
    const { planName, merchantEmail } = body;

    const merchantId = account._id;

    if (!planName) {
      return NextResponse.json(
        {
          success: false,
          error: "planName is required",
        },
        { status: 400 },
      );
    }

    // Get plan from hardcoded list
    const plan = HARDCODED_PLANS[planName];
    if (!plan) {
      return NextResponse.json(
        {
          success: false,
          error: `Plan "${planName}" not found`,
        },
        { status: 404 },
      );
    }

    // The server's plan price, less this retailer's approved special discount if they have one
    // (held for this checkout; used when the payment succeeds — lib/services/network/specialDiscountService.js).
    const paymentObjectId = new mongoose.Types.ObjectId();
    const { discount, price: finalAmount, amountOff } = await reserveDiscount(merchantId, paymentObjectId, plan.price);
    const releaseDiscount = () =>
      discount
        ? SpecialDiscount.updateOne({ _id: discount._id, reservedPaymentId: paymentObjectId }, { $set: { reservedPaymentId: null, reservedAt: null } }).catch(() => {})
        : null;

    if (finalAmount <= 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Cannot create payment order for free plans",
        },
        { status: 400 },
      );
    }

    // Create Razorpay order (or mock order if test mode enabled)
    // Amount should be in paise (multiply by 100)
    let razorpayOrder;
    let payment;
    const amountInPaise = Math.round(finalAmount * 100);

    try {
    if (mockPaymentService.isTestModeEnabled()) {
      console.log('✓ Using mock payment for testing');
      razorpayOrder = mockPaymentService.createMockOrder({
        amount: amountInPaise,
        currency: "INR",
        receipt: `order_${merchantId}_${Date.now()}`,
        notes: {
          planName: planName,
          merchantId: merchantId.toString(),
          testMode: true,
        },
      });
    } else {
      razorpayOrder = await razorpay.orders.create({
        amount: amountInPaise,
        currency: "INR",
        receipt: `order_${merchantId}_${Date.now()}`,
        notes: {
          planName: planName,
          merchantId: merchantId.toString(),
        },
      });
    }

    // Save payment record. totalAmount (required) and planType (read by payment/verify) were
    // missing before P1 step 12, so no checkout could save and SMART buyers would get CORE.
    payment = new Payment({
      _id: paymentObjectId,
      merchantId,
      planName,
      amount: finalAmount,
      tax: 0,
      totalAmount: finalAmount,
      currency: "INR",
      gatewayOrderId: razorpayOrder.id,
      status: "created",
      paymentMethod: "razorpay",
      metadata: {
        planType: planName,
        listPrice: plan.price,
        originalPrice: plan.originalPrice,
        discount: plan.originalPrice - finalAmount,
        ...(discount ? { specialDiscountId: String(discount._id), discountAmount: amountOff } : {}),
      },
    });

    await payment.save();
    } catch (orderError) {
      await releaseDiscount();
      throw orderError;
    }

    // Return response with Razorpay credentials
    return NextResponse.json(
      {
        success: true,
        data: {
          orderId: razorpayOrder.id,
          amount: amountInPaise, // Return in paise
          ...(discount ? { specialDiscount: { amountOff, listPrice: plan.price } } : {}),
          currency: "INR",
          paymentId: payment._id.toString(),
          razorpayKeyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
          planName,
          merchantEmail,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error creating payment order:", error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Error creating payment order",
      },
      { status: 500 },
    );
  }
}
