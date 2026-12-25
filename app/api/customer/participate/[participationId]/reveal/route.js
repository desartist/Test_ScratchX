import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/connectDB";
import CustomerParticipation from "@/models/customerParticipationModel";
import ScratchCardRecord from "@/models/scratchCardRecordModel";
import {
  CLAIM_WINDOW_MS,
  REVEAL_GRACE_MS,
  isWithinRevealWindow,
  readDeviceId,
} from "@/lib/participationCooldown";

/**
 * POST /api/customer/participate/[participationId]/reveal
 *
 * The customer scratched their card (step 3 of bill range → pick a card → scratch → claim).
 * The reward is now SEEN, not yet claimed: the play becomes "scratched" and the customer has
 * CLAIM_WINDOW_MS to claim it with their name and mobile (…/claim). Limited-prize stock and the
 * campaign's redeemed count move at the claim, so a scratch that is never claimed uses up the
 * scratch card but no prize. Only the browser that played may scratch.
 */
export async function POST(request, { params }) {
  try {
    await connectDB();

    const { participationId } = await params;
    if (!participationId || !mongoose.Types.ObjectId.isValid(participationId)) {
      return NextResponse.json(
        { success: false, error: `Invalid participation ID format: ${participationId}` },
        { status: 400 },
      );
    }

    const participation = await CustomerParticipation.findById(participationId).setOptions({ includeUnclaimed: true });
    if (!participation) {
      return NextResponse.json(
        { success: false, error: `Participation not found with ID: ${participationId}` },
        { status: 404 },
      );
    }

    // The card belongs to the browser that played it.
    if (participation.device_id && participation.device_id !== readDeviceId(request)) {
      return NextResponse.json(
        { success: false, error: "This card was opened on another device. Please scan the QR code again." },
        { status: 403 },
      );
    }

    const claimBy = (revealedAt) => new Date(new Date(revealedAt).getTime() + CLAIM_WINDOW_MS);

    // Scratched already (a retry or a second tab): same answer, nothing changes.
    if (participation.status === "scratched") {
      return NextResponse.json({
        success: true,
        data: { status: "scratched", revealedAt: participation.revealed_at, claimBy: claimBy(participation.revealed_at) },
      });
    }
    if (participation.status === "revealed" || participation.status === "redeemed") {
      return NextResponse.json(
        { success: false, error: "Reward already claimed" },
        { status: 400 },
      );
    }

    // A retired attempt (the customer picked another bill range, see /api/customer/participate)
    // must not be scratchable — otherwise the old tab could reveal a second card.
    if (participation.status === "expired" || participation.status === "failed") {
      return NextResponse.json(
        { success: false, error: "This session has expired. Please scan the QR code again.", expired: true },
        { status: 410 },
      );
    }

    // Stale session: the 5-minute window to scratch has passed (with a short grace for a
    // customer who was mid-scratch when it closed).
    if (!isWithinRevealWindow(participation, { graceMs: REVEAL_GRACE_MS })) {
      return NextResponse.json(
        { success: false, error: "This session has expired. Please scan the QR code again.", expired: true },
        { status: 410 },
      );
    }

    const revealedAt = new Date();

    // Only the request that moves the play verified → scratched counts (a double tap can't
    // scratch twice). The card goes generated → revealed with it.
    const scratched = await CustomerParticipation.findOneAndUpdate(
      { _id: participation._id, status: { $in: ["initiated", "verified"] } },
      { $set: { status: "scratched", revealed_at: revealedAt } },
      { new: true },
    ).setOptions({ includeUnclaimed: true });
    if (!scratched) {
      const now = await CustomerParticipation.findById(participation._id).setOptions({ includeUnclaimed: true }).lean();
      return NextResponse.json({
        success: true,
        data: { status: now?.status, revealedAt: now?.revealed_at, claimBy: now?.revealed_at ? claimBy(now.revealed_at) : null },
      });
    }
    if (participation.scratch_card_id) {
      await ScratchCardRecord.updateOne(
        { _id: participation.scratch_card_id, status: "generated" },
        { $set: { status: "revealed", revealed_at: revealedAt } },
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: { status: "scratched", revealedAt, claimBy: claimBy(revealedAt) },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("❌ Error in reveal endpoint:", error);
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { success: false, error: "Invalid JSON in request body", data: null },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { success: false, error: "Internal server error", data: null },
      { status: 500 },
    );
  }
}
