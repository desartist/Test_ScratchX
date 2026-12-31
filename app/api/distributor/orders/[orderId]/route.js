/**
 * GET /api/distributor/orders/[orderId] - Get order details
 * (confirming an order without a payment is closed; see the 'confirm' action below)
 * POST /api/distributor/orders/[orderId]/cancel - Cancel order
 */

import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import { purchaseService } from '@/lib/services/distributor';

export async function GET(request, { params }) {
  try {
    await connectDB();
    const { account, error: authError } = await requireAuth();
    if (authError) return authError;

    if (account.role !== 'Distributor') {
      return NextResponse.json(
        { success: false, error: 'Only distributors can view orders' },
        { status: 403 }
      );
    }

    const order = await purchaseService.getOrderDetails(params.orderId, account._id);

    return NextResponse.json(
      {
        success: true,
        data: {
          id: order._id,
          orderNumber: order.orderNumber,
          invoiceNumber: order.invoiceNumber,
          status: order.orderStatus,
          paymentStatus: order.paymentStatus,
          items: order.items,
          pricing: order.pricing,
          paymentMethod: order.paymentMethod,
          createdAt: order.createdAt,
          submittedAt: order.submittedAt,
          confirmedAt: order.confirmedAt,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[API] Error fetching order:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch order' },
      { status: error.message?.includes('Unauthorized') ? 403 : 500 }
    );
  }
}

export async function POST(request, { params }) {
  try {
    await connectDB();
    const { account, error: authError } = await requireAuth();
    if (authError) return authError;

    if (account.role !== 'Distributor') {
      return NextResponse.json(
        { success: false, error: 'Only distributors can manage orders' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const action = body.action;

    if (action === 'confirm') {
      // Closed: it marked the distributor's own order as paid without any payment. Orders are confirmed
      // only by a verified payment (POST /api/distributor/plans/verify).
      return NextResponse.json(
        { success: false, error: 'Orders are confirmed after payment. Please buy plans in the Marketplace.', code: 'PAYMENT_REQUIRED' },
        { status: 410 }
      );
    } else if (action === 'cancel') {
      // Cancel order
      const order = await purchaseService.cancelOrder(
        params.orderId,
        account._id,
        body.reason
      );

      return NextResponse.json(
        {
          success: true,
          message: 'Order cancelled',
          data: {
            orderId: order._id,
            status: order.orderStatus,
          },
        },
        { status: 200 }
      );
    } else {
      return NextResponse.json(
        { success: false, error: 'Invalid action' },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error('[API] Error processing order action:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to process order' },
      { status: 500 }
    );
  }
}
