import { requireAuth } from "@/lib/auth";
import { connectDB } from "@/lib/connectDB";
import Notification from "@/models/notificationModel";
import { notificationOwnerFilter } from "@/lib/ownerType";

/**
 * POST /api/notifications/[id]/dismiss
 *
 * Dismiss/delete a notification
 */
export async function POST(request, { params }) {
  try {
    await connectDB();
    const { account, error } = await requireAuth();
    if (error) return error;

    const { id } = await params;

    // Only the caller's own notification (it used to delete any id).
    const deleted = await Notification.findOneAndDelete({ _id: id, ...notificationOwnerFilter(account) }).catch(() => null);
    if (!deleted) return Response.json({ success: false, error: "Not found" }, { status: 404 });

    return Response.json(
      {
        success: true,
        message: "Notification dismissed",
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Dismiss error:", error);
    return Response.json(
      {
        success: false,
        error: error.message || "Failed to dismiss notification",
      },
      { status: 500 }
    );
  }
}
