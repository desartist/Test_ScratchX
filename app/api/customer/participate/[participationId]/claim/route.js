import crypto from "crypto";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/connectDB";
import CustomerParticipation from "@/models/customerParticipationModel";
import ScratchCardRecord from "@/models/scratchCardRecordModel";
import { redeemInventory } from "@/lib/services/inventoryManagementService";
import {
  getCooldown,
  isWithinClaimWindow,
  readDeviceId,
  REVEAL_GRACE_MS,
} from "@/lib/participationCooldown";
import {
  MESSAGES as REWARD_MESSAGES,
  returnRewardStock,
  runAllOrNothing,
  takeRewardStock,
} from "@/lib/services/rewardInventoryService";

/**
 * POST /api/customer/participate/[participationId]/claim
 * Body: { customerName, customerMobile }
 *
 * Step 4 of the customer flow (bill range → pick a card → scratch → CLAIM → show at counter).
 * The customer has scratched their card and seen the reward; now they give their name and
 * mobile to keep it. Claiming:
 *  - checks the per-mobile cooldown (one reward per mobile per campaign every 15 minutes);
 *  - takes one unit of a limited prize (an unclaimed scratch never uses up prize stock);
 *  - counts the redemption on the campaign (redeemed_scratch_cards, "redeemed" transaction);
 *  - gives the Reward ID (SX-123456) and starts the 5-minute window to show it at the counter.
 * Only the browser that played may claim. Claiming twice with the same mobile returns the same
 * Reward ID.
 */

const COUNTER_WINDOW_MS = 5 * 60 * 1000;
const NAME_MAX = 100;

const fail = (status, error, data = null) => NextResponse.json({ success: false, error, data }, { status });

/** "SX-" + 6 digits; unique per campaign (unique index), retried on the rare clash. */
const newRewardCode = () => `SX-${crypto.randomInt(100000, 1000000)}`;

function claimedReply(p) {
  return NextResponse.json({
    success: true,
    data: {
      status: p.status,
      rewardCode: p.reward_code,
      claimedAt: p.claimed_at,
      rewardClaimExpiresAt: p.reward_claim_expires_at,
      customerName: p.customer_name,
    },
  });
}

export async function POST(request, { params }) {
  try {
    await connectDB();
    const { participationId } = await params;
    if (!participationId || !mongoose.Types.ObjectId.isValid(participationId)) {
      return fail(400, "Invalid participation ID");
    }

    const body = await request.json().catch(() => ({}));
    const customerName = typeof body.customerName === "string" ? body.customerName.replace(/\s+/g, " ").trim() : "";
    const customerMobile = typeof body.customerMobile === "string" ? body.customerMobile.trim() : "";
    if (customerName.length < 2 || customerName.length > NAME_MAX) {
      return fail(400, "Please enter your name.", { field: "customerName" });
    }
    if (!/^[0-9]{10}$/.test(customerMobile)) {
      return fail(400, "Please enter a valid 10-digit mobile number.", { field: "customerMobile" });
    }

    const participation = await CustomerParticipation.findById(participationId).setOptions({ includeUnclaimed: true });
    if (!participation) return fail(404, "Participation not found");

    if (participation.device_id && participation.device_id !== readDeviceId(request)) {
      return fail(403, "This reward was opened on another device. Please scan the QR code again.");
    }

    // Already claimed: the same customer gets the same Reward ID back (a retry or a refresh).
    if (participation.status === "revealed" || participation.status === "redeemed") {
      if (participation.customer_mobile === customerMobile) return claimedReply(participation);
      return fail(409, "This reward has already been claimed.");
    }
    if (participation.status !== "scratched") {
      if (participation.status === "expired" || participation.status === "failed") {
        return fail(410, "This session has expired. Please scan the QR code again.", { expired: true });
      }
      return fail(400, "Scratch your card first.");
    }
    if (!isWithinClaimWindow(participation, { graceMs: REVEAL_GRACE_MS })) {
      return fail(410, "The time to claim this reward has passed. Please scan the QR code again.", { expired: true });
    }

    // One reward per mobile per campaign every 15 minutes.
    const cooldown = await getCooldown(participation.campaign_id, customerMobile);
    if (cooldown.inCooldown) {
      const { remainingMinutes } = cooldown;
      return fail(
        429,
        `This number already claimed a reward here. You can claim again in ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}.`,
        { cooldown: true, remainingMinutes, lastParticipationAt: cooldown.revealedAt },
      );
    }

    const claimedAt = new Date();
    let claimed = null;
    for (let attempt = 0; attempt < 5 && !claimed; attempt += 1) {
      const rewardCode = newRewardCode();
      try {
        claimed = await runAllOrNothing(async ({ session, onRollback }) => {
          // Only the request that moves scratched → revealed claims (a double tap can't claim twice).
          const doc = await CustomerParticipation.findOneAndUpdate(
            { _id: participation._id, status: "scratched" },
            {
              $set: {
                status: "revealed",
                customer_name: customerName,
                customer_mobile: customerMobile,
                customer_consent: true,
                is_repeat_customer: Boolean(cooldown.last),
                claimed_at: claimedAt,
                reward_id: participation.scratch_card_id,
                reward_code: rewardCode,
                reward_claim_expires_at: new Date(claimedAt.getTime() + COUNTER_WINDOW_MS),
              },
            },
            { new: true, session, runValidators: true },
          ).setOptions({ includeUnclaimed: true });
          if (!doc) return null;
          onRollback(() =>
            CustomerParticipation.updateOne(
              { _id: doc._id, status: "revealed" },
              {
                $set: { status: "scratched", customer_consent: false, is_repeat_customer: false },
                $unset: { customer_name: 1, customer_mobile: 1, claimed_at: 1, reward_code: 1, reward_claim_expires_at: 1, reward_id: 1 },
              },
            ),
          );

          // The prize: one unit of a limited reward, taken once per card (stock_stage marks it).
          const card = await ScratchCardRecord.findOneAndUpdate(
            { _id: doc.scratch_card_id, stock_stage: { $ne: "reveal" } },
            { $set: { stock_stage: "reveal" } },
            { new: true, session },
          );
          if (card) {
            onRollback(() => ScratchCardRecord.updateOne({ _id: card._id }, { $set: { stock_stage: null } }));
            if (card.reward_id) {
              const stock = await takeRewardStock({ rangeId: card.range_id, rewardId: card.reward_id, session });
              if (stock.tracked) {
                onRollback(() => returnRewardStock({ rangeId: card.range_id, rewardId: card.reward_id, reactivate: stock.deactivated }));
              }
            }
          }
          return doc;
        });
      } catch (err) {
        if (err?.code === 11000 && /reward_code/.test(String(err?.message))) continue; // Reward ID clash: new code
        if (err?.code === "OUT_OF_STOCK") {
          // The last unit went to someone who claimed first. Retire this play and lift the
          // device lock (revealed_at) so the customer can scan again straight away.
          await CustomerParticipation.updateOne(
            { _id: participation._id, status: "scratched" },
            { $set: { status: "expired", revealed_at: null } },
          );
          await ScratchCardRecord.updateOne(
            { _id: participation.scratch_card_id },
            { $set: { status: "expired", is_expired: true } },
          );
          return fail(410, `${REWARD_MESSAGES.OUT_OF_STOCK} Please scan the QR code again.`, { code: "OUT_OF_STOCK", expired: true });
        }
        throw err;
      }
      if (claimed === null) {
        // Lost a race with another claim of the same card: answer with whatever it is now.
        const now = await CustomerParticipation.findById(participation._id).setOptions({ includeUnclaimed: true }).lean();
        if (now && (now.status === "revealed" || now.status === "redeemed") && now.customer_mobile === customerMobile) {
          return claimedReply(now);
        }
        return fail(409, "This reward has already been claimed.");
      }
    }
    if (!claimed) return fail(500, "Could not create a Reward ID. Please try again.");

    // The claim is the redemption: count it on the campaign.
    const redeemed = await redeemInventory(
      claimed.campaign_id,
      claimed.merchant_id,
      claimed.merchant_id,
      request.headers.get("x-forwarded-for") || "unknown",
    );
    if (!redeemed.success) console.error("[claim] redeemed count not updated:", redeemed.error);

    return claimedReply(claimed);
  } catch (error) {
    console.error("❌ Error in claim endpoint:", error);
    return fail(500, "Internal server error");
  }
}
