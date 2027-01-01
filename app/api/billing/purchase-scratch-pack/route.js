/**
 * POST /api/billing/purchase-scratch-pack — closed until packs can be paid for.
 *
 * It used to add scratches without any payment (a stand-in from before Razorpay). When packs are
 * sold online, add them only after the payment is verified, as POST /api/payment/verify does for plans.
 */
export async function POST() {
  return Response.json(
    { success: false, error: "Scratch packs can't be bought online yet. Please contact support.", code: 'PAYMENT_REQUIRED' },
    { status: 410 },
  );
}
