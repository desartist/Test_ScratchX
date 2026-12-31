/**
 * POST /api/billing/activate-plan — closed.
 *
 * It used to activate a plan for whoever was signed in, without any payment (from before Razorpay).
 * A plan is activated only by a verified payment (POST /api/subscription/activate, then
 * POST /api/payment/verify), by ScratchX (POST /api/admin/subscription/assign) or from a
 * distributor's paid licences.
 */
export async function POST() {
  return Response.json(
    { success: false, error: 'Plans are activated after payment. Please choose your plan in Billing.', code: 'PAYMENT_REQUIRED' },
    { status: 410 },
  );
}
