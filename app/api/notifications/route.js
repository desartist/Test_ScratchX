/**
 * GET /api/notifications
 * Get all notifications for authenticated user
 */

import { NextResponse } from "next/server";
import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Notification from "@/models/notificationModel";
import notificationService from "@/lib/services/notificationService";
import { notificationOwnerType } from "@/lib/ownerType";

export async function GET(request) {
  await connectDB();
  const { account, error: authError } = await requireAuth();
  if (authError) return authError;

  try {
    const ownerType = notificationOwnerType(account.role);
    const limit = parseInt(request.nextUrl.searchParams.get("limit")) || 20;

    const notifications = await notificationService.getNotifications(
      account._id,
      ownerType,
      limit
    );
    const unread = await Notification.countDocuments({
      ownerId: account._id,
      ownerType,
      read: false,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          notifications,
          unread,
        },
        count: notifications.length,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[Get Notifications] Error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to fetch notifications",
      },
      { status: 500 }
    );
  }
}
