import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/connectDB";
import { requireAuth } from "@/lib/auth";
import Notification from "@/models/notificationModel";
import { notificationOwnerFilter } from "@/lib/ownerType";

// POST /api/notifications/[id]/read: marks the signed-in account's own notification read.
// Anything else (someone else's, or no such id) answers 404.
export async function POST(request, { params }) {
  await connectDB();
  const { account, error } = await requireAuth();
  if (error) return error;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: id, ...notificationOwnerFilter(account) },
      { read: true, readAt: new Date() }
    );
    if (!updated) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
