import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Notification from "@/models/notificationModel";
import { notificationOwnerFilter } from "@/lib/ownerType";

// DELETE /api/notifications/[id]: the signed-in account's own notification only.
// Anything else (someone else's, or no such id) answers 404.
export async function DELETE(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
  try {
    const deleted = await Notification.findOneAndDelete({ _id: id, ...notificationOwnerFilter(account) });
    if (!deleted) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
