import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/connectDB";
import Campaign from "@/models/campaignModel";
import Range from "@/models/rangeModel";
import Store from "@/models/storeModel";
import Account from "@/models/accountModel";
import CustomerParticipation from "@/models/customerParticipationModel";
import ScratchCardRecord from "@/models/scratchCardRecordModel";
import { consumeInventory } from "@/lib/services/inventoryManagementService";
import { validateCoordinates } from "@/lib/utils/geoUtils";
import crypto from "crypto";
import {
  DEVICE_COOKIE,
  deviceCookieOptions,
  readDeviceId,
  getDeviceLock,
  findResumableForDevice,
} from "@/lib/participationCooldown";
import { enforce, clientIp } from "@/lib/rateLimit";
import { IS_DEMO } from "@/lib/demoMode";
import {
  pickEligibleReward,
  MESSAGES as REWARD_MESSAGES,
} from "@/lib/services/rewardInventoryService";
import { CUSTOMER_GPS_REQUIRED, CUSTOMER_LOCATION_VALIDATION_ENABLED } from "@/lib/featureFlags";
import { ipLocationFromRequest, ipLocationLabel } from "@/lib/ipGeolocation";

// New plays one IP may start per campaign per 15 minutes. Generous, because a store's Wi-Fi or a
// mobile carrier puts many real customers behind one IP; it only bounds someone who clears
// cookies to get round the device lock.
const PLAYS_PER_IP = [40, 15 * 60 * 1000];

/**
 * POST /api/customer/participate
 *
 * Step 1 of the customer flow: the customer picked a bill range, and gets their scratch cards.
 * No name or mobile yet — those come when they claim the reward after scratching
 * (POST /api/customer/participate/[id]/claim). The play is tied to this browser (sx_device
 * cookie): one scratch per device per campaign every 15 minutes, and only this device can claim.
 * NOTE: This version does NOT use MongoDB transactions (for development without replica set)
 */
export async function POST(request) {
  // Set the device cookie on every answer when this browser didn't have one yet.
  const existingDeviceId = readDeviceId(request);
  const deviceId = existingDeviceId || crypto.randomUUID();
  const reply = (body, init) => {
    const res = NextResponse.json(body, init);
    if (!existingDeviceId) res.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
    return res;
  };
  try {
    await connectDB();

    const body = await request.json();
    console.log("📤 Incoming Request Body:", {
      campaignId: body.campaignId,
      rangeId: body.rangeId,
      verifiedStore: body.verifiedStore
        ? {
            storeId: body.verifiedStore.storeId,
            storeName: body.verifiedStore.storeName,
          }
        : null,
    });

    const {
      campaignId,
      rangeId,
      billAmount,
      customerLatitude,
      customerLongitude,
      customerAccuracy,
      customerConsent,
      verifiedStore,
      staffId,
    } = body;

    // ===== VALIDATION =====
    if (!campaignId) {
      return reply(
        { success: false, error: "campaignId is required", data: null },
        { status: 400 },
      );
    }

    if (!rangeId) {
      return reply(
        { success: false, error: "rangeId is required", data: null },
        { status: 400 },
      );
    }

    if (
      billAmount === undefined ||
      billAmount === null ||
      typeof billAmount !== "number" ||
      billAmount < 0
    ) {
      return reply(
        {
          success: false,
          error: "billAmount must be a non-negative number",
          data: null,
        },
        { status: 400 },
      );
    }

    // ===== FETCH CAMPAIGN & MERCHANT BUSINESS TYPE (early) =====
    // Needed before the location checks below: wholesale merchants sell in
    // bulk to other businesses rather than walk-in customers, so the
    // "customer is physically at the store" GPS requirement doesn't apply
    // to their campaigns.
    const campaignForLocationCheck = await Campaign.findById(campaignId);
    if (!campaignForLocationCheck) {
      return reply(
        { success: false, error: "Campaign not found", data: null },
        { status: 404 },
      );
    }
    const merchantForLocationCheck = await Account.findById(
      campaignForLocationCheck.merchantId,
    )
      .select("profile.businessModel")
      .lean();
    const isWholesale =
      merchantForLocationCheck?.profile?.businessModel === "Wholesale";
    // Whether being too far from the store turns the customer away — off
    // for now (lib/featureFlags.js CUSTOMER_LOCATION_VALIDATION_ENABLED), and never on
    // demo.thescratchx.com (its stores are sample addresses; prospects play from anywhere).
    const enforceStoreDistance = !isWholesale && !IS_DEMO && CUSTOMER_LOCATION_VALIDATION_ENABLED;

    // ===== CUSTOMER LOCATION =====
    // GPS from the scan page when it sent one; otherwise (the GPS popup is
    // switched off — CUSTOMER_GPS_PROMPT_ENABLED) an approximate, city-level
    // location from the request's IP, so a location is still recorded
    // without asking the customer anything.
    let custLat = null;
    let custLng = null;
    let locationSource = null;
    let locationCity = null;
    const sentGps =
      customerLatitude !== undefined && customerLatitude !== null &&
      customerLongitude !== undefined && customerLongitude !== null;

    if (sentGps) {
      if (
        typeof customerLatitude !== "number" ||
        typeof customerLongitude !== "number" ||
        !validateCoordinates(customerLatitude, customerLongitude)
      ) {
        return reply(
          {
            success: false,
            error:
              "Invalid coordinate ranges. Latitude: -90 to 90, Longitude: -180 to 180",
            data: null,
          },
          { status: 400 },
        );
      }
      custLat = customerLatitude;
      custLng = customerLongitude;
      locationSource = "gps";
    } else if (!isWholesale && !IS_DEMO && CUSTOMER_GPS_REQUIRED) {
      // A precise position is needed (distance check / GPS prompt on).
      return reply(
        {
          success: false,
          error: "customerLatitude is required and must be a number",
          data: null,
        },
        { status: 400 },
      );
    } else {
      const ipLoc = ipLocationFromRequest(request);
      if (ipLoc) {
        custLat = ipLoc.latitude;
        custLng = ipLoc.longitude;
        locationSource = "ip";
        locationCity = ipLocationLabel(ipLoc);
      }
    }

    // Consent is given with the name and mobile, at claim time.
    if (customerConsent !== undefined && typeof customerConsent !== "boolean") {
      return reply(
        {
          success: false,
          error: "customerConsent must be a boolean",
          data: null,
        },
        { status: 400 },
      );
    }

    // Validate verified store — wholesale campaigns (and every campaign while
    // the distance check is off) only need a store identified, not GPS-matched.
    if (
      !verifiedStore ||
      !verifiedStore.storeId ||
      (enforceStoreDistance &&
        (verifiedStore.latitude === undefined ||
          verifiedStore.longitude === undefined))
    ) {
      return reply(
        {
          success: false,
          error: "Store location verification failed",
          data: null,
        },
        { status: 400 },
      );
    }

    console.log("📍 Verified Store:", {
      storeId: verifiedStore.storeId,
      storeName: verifiedStore.storeName,
      latitude: verifiedStore.latitude,
      longitude: verifiedStore.longitude,
    });

    // ===== DEVICE LOCK =====
    // This browser already scratched a card of this campaign in the last 15 minutes. (The
    // per-mobile cooldown is checked again when the customer claims.)
    const deviceLock = await getDeviceLock(campaignId, deviceId);
    if (deviceLock.locked) {
      const { remainingMinutes } = deviceLock;
      return reply(
        {
          success: false,
          error: `You can participate again in ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}.`,
          data: {
            cooldown: true,
            remainingMinutes,
            lastParticipationAt: deviceLock.scratchedAt,
          },
        },
        { status: 429 },
      );
    }

    // ===== VALIDATE CAMPAIGN (already fetched above for the wholesale check) =====
    const campaign = campaignForLocationCheck;

    if (campaign.status !== "active") {
      return reply(
        { success: false, error: "Campaign is not active", data: null },
        { status: 400 },
      );
    }

    console.log("📦 Checking inventory:", {
      remainingCards: campaign.remaining_scratch_cards,
    });

    if (
      !campaign.remaining_scratch_cards ||
      campaign.remaining_scratch_cards <= 0
    ) {
      return reply(
        {
          success: false,
          error: "All scratch cards for this campaign have been used",
          data: null,
        },
        { status: 400 },
      );
    }

    // ===== RE-VALIDATE LOCATION =====
    // Wholesale: skipped entirely. Otherwise the distance is always worked
    // out and recorded; it only REJECTS when the store-distance check is on.
    let distanceFromStore = null;

    // Only from real GPS — a distance worked out from an IP estimate would be
    // kilometres off and misleading in reports.
    if (!isWholesale && locationSource === "gps") {
      const ALLOWED_RADIUS_METERS = 250;
      // Same accuracy-aware widening as /api/customer/location-verify — a
      // customer's own GPS uncertainty is added to the base radius (capped),
      // so a genuinely imprecise-but-honest fix isn't rejected here.
      const MAX_ACCURACY_BONUS_METERS = 200;
      const accuracyBonus =
        typeof customerAccuracy === "number" && customerAccuracy > 0
          ? Math.min(customerAccuracy, MAX_ACCURACY_BONUS_METERS)
          : 0;
      const effectiveRadiusMeters = ALLOWED_RADIUS_METERS + accuracyBonus;

      const { calculateDistance } = require("@/lib/utils/distanceCalculator");

      // Re-fetch the store's live coordinates from the DB rather than trusting
      // whatever the client submitted in verifiedStore — otherwise a merchant
      // editing the store's location between the location-verify call and this
      // submission could let this check disagree with that one.
      const liveStore = await Store.findById(verifiedStore.storeId).lean();
      const storeLat = liveStore?.latitude ?? verifiedStore.latitude;
      const storeLon = liveStore?.longitude ?? verifiedStore.longitude;

      try {
        if (typeof storeLat !== "number" || typeof storeLon !== "number") {
          throw new Error(
            `Invalid store coordinates: lat=${storeLat}, lon=${storeLon}`,
          );
        }

        distanceFromStore = Math.round(
          calculateDistance(
            custLat,
            custLng,
            storeLat,
            storeLon,
          ),
        );
      } catch (err) {
        console.error("❌ Distance calculation error:", err.message);
        // Only a blocker when the distance check is enforced; otherwise the
        // participation just goes without a recorded distance.
        if (enforceStoreDistance) {
          return reply(
            {
              success: false,
              error: "Location validation failed: " + err.message,
              data: null,
            },
            { status: 400 },
          );
        }
      }

      console.log("📏 Distance calculated:", {
        distance: distanceFromStore,
        allowedRadius: effectiveRadiusMeters,
        enforced: enforceStoreDistance,
      });

      if (enforceStoreDistance && distanceFromStore > effectiveRadiusMeters) {
        return reply(
          {
            success: false,
            error: `You must be within ${effectiveRadiusMeters}m of the store. You are ${distanceFromStore}m away.`,
            data: null,
          },
          { status: 400 },
        );
      }
    } else if (isWholesale) {
      console.log("🏬 Wholesale merchant — skipping customer location validation entirely");
    }

    const matchedStoreId = verifiedStore.storeId;
    const matchedStoreName = verifiedStore.storeName;

    console.log("✅ Store matched:", {
      storeId: matchedStoreId,
      storeName: matchedStoreName,
      distance: distanceFromStore,
      isWholesale,
    });

    // ===== ATTRIBUTE TO TEAM MEMBER (optional) =====
    // staffId is only present when the customer scanned that specific team
    // member's own personalized QR (see CampaignQrStudio). A missing or
    // invalid staffId never blocks the scan — it just leaves the
    // participation unattributed, exactly like every QR printed before this
    // feature existed.
    let handledByStaffId = null;
    if (staffId && mongoose.Types.ObjectId.isValid(staffId)) {
      const staffAccount = await Account.findOne({
        _id: staffId,
        storeId: matchedStoreId,
        role: { $in: ["Store_Manager", "Store_Staff"] },
        status: "active",
      })
        .select("_id")
        .lean();
      if (staffAccount) {
        handledByStaffId = staffAccount._id;
      } else {
        console.log("⚠️ staffId provided but not a valid active team member for this store — ignoring", { staffId, matchedStoreId });
      }
    }

    // ===== FETCH & VALIDATE RANGE =====
    const range = await Range.findById(rangeId);
    if (!range) {
      return reply(
        { success: false, error: "Range not found", data: null },
        { status: 404 },
      );
    }

    if (range.campaignId.toString() !== campaignId) {
      return reply(
        {
          success: false,
          error: "Range does not belong to this campaign",
          data: null,
        },
        { status: 400 },
      );
    }

    console.log("🎁 Loading rewards for range:", rangeId);

    if (!range.rewards || range.rewards.length === 0) {
      return reply(
        {
          success: false,
          error: "No rewards configured for this range",
          data: null,
        },
        { status: 400 },
      );
    }

    // ===== RESUME AN UNREVEALED ATTEMPT =====
    // Since only a revealed coupon triggers the cooldown, a customer can now
    // submit, go back, and submit again. Every fresh participation consumes a
    // scratch card from the merchant's inventory and rolls a new reward, so
    // re-creating one on each resubmit would drain inventory. Instead, hand
    // back the attempt they already have — same coupon, nothing consumed.
    const resumable = await findResumableForDevice(campaignId, deviceId);
    if (resumable) {
      if (
        String(resumable.range_id) === String(rangeId) &&
        resumable.scratch_card_id
      ) {
        const participationIdString = resumable._id.toString();
        console.log("↩️ Resuming unrevealed participation:", participationIdString);
        return reply(
          {
            success: true,
            data: {
              resumed: true,
              participation: {
                _id: resumable._id,
                campaignId: resumable.campaign_id,
                storeId: resumable.store_id,
                matchedStoreId: resumable.matched_store_id,
                matchedStoreName: resumable.matched_store_name,
                status: resumable.status,
                createdAt: resumable.createdAt,
              },
              participationId: participationIdString,
              scratchCardId: resumable.scratch_card_id.toString(),
              expiresAt: resumable.expires_at,
              rewardScreenUrl: `/customer/campaign/${campaign._id}/scratch/${participationIdString}`,
            },
          },
          { status: 200 },
        );
      }

      // They picked a different bill range this time, so the old attempt's
      // pre-rolled reward is for the wrong range. Retire it — otherwise it
      // stays revealable in another tab alongside the new one, and the
      // customer could reveal two coupons in a single visit.
      resumable.status = "expired";
      await resumable.save();
    }

    // ===== NEW PLAY: per-IP limit (bounds clearing cookies to dodge the device lock) =====
    try {
      await enforce(`iw-play:${campaignId}:${clientIp(request)}`, PLAYS_PER_IP);
    } catch (err) {
      if (err?.statusCode === 429) {
        return reply({ success: false, error: err.message, data: null }, { status: 429 });
      }
      throw err;
    }

    // ===== PICK AN ELIGIBLE REWARD =====
    // Same uniform random pick as before, but only over rewards that may be
    // issued: active, and (if quantity-limited) with stock left. Inactive /
    // exhausted rewards stay configured and the customer still sees the
    // configured number of cards — they just can't be won. Stock itself is
    // NOT touched here; it moves when the coupon is redeemed — which, while
    // there's no cashier, is the moment the customer scratches it (reveal).
    //
    // This all happens before consumeInventory and before any participation
    // is created, so a customer who can't be given a reward costs nothing.
    let selectedRewardRaw = pickEligibleReward(range.rewards);

    // Re-check the pick against the live document just before issuing, so a
    // merchant who deactivates a reward (or a redemption that empties it) in
    // the moment since `range` was read doesn't get it issued from stale data.
    if (selectedRewardRaw?.rewardId) {
      const stillEligible = await Range.exists({
        _id: rangeId,
        rewards: {
          $elemMatch: {
            rewardId: String(selectedRewardRaw.rewardId),
            isActive: { $ne: false },
            $or: [{ quantityEnabled: { $ne: true } }, { remainingQuantity: { $gt: 0 } }],
          },
        },
      });
      if (!stillEligible) {
        const fresh = await Range.findById(rangeId).lean();
        selectedRewardRaw = pickEligibleReward(fresh?.rewards);
      }
    }

    if (!selectedRewardRaw) {
      return reply(
        {
          success: false,
          error: REWARD_MESSAGES.NO_REWARDS,
          data: { code: "NO_REWARDS_AVAILABLE" },
        },
        { status: 409 },
      );
    }

    // Map reward type to valid enum: 'discount', 'freeItem', 'cashback', 'voucher'
    const mapRewardType = (type) => {
      const typeMap = {
        'flat': 'discount',
        'percentage': 'cashback',
        'gift': 'freeItem',
        'Fixed Amount': 'discount',
        'Percentage': 'cashback',
        'Gift': 'freeItem',
      };
      return typeMap[type] || 'discount';
    };

    const rawType = selectedRewardRaw.type || '';
    const isGift = rawType === 'gift' || rawType === 'Gift';
    const rawValue = selectedRewardRaw.value;
    const giftImage = isGift && typeof rawValue === 'string' && rawValue.startsWith('data:image/') ? rawValue : null;

    const selectedReward = {
      reward_type: mapRewardType(rawType),
      reward_value: isGift ? 0 : (parseFloat(rawValue) || 0),
      reward_image: giftImage,
      reward_description: selectedRewardRaw.description || (isGift ? 'Gift' : `${rawType}: ${rawValue}`)
    };

    console.log("🎲 Random reward selected:", {
      type: selectedReward.reward_type,
      value: selectedReward.reward_value,
      description: selectedReward.reward_description,
    });

    // ===== CONSUME INVENTORY =====
    // Use 'mobile_app' for QR code customer scans (valid enum value)
    const inventoryResult = await consumeInventory(
      campaignId,
      campaign.merchantId.toString(),
      campaign.merchantId.toString(),
      request.headers.get("x-forwarded-for") || "unknown",
      "mobile_app",
    );

    if (!inventoryResult.success) {
      return reply(
        { success: false, error: inventoryResult.error, data: null },
        { status: 400 },
      );
    }

    // ===== CREATE PARTICIPATION FIRST =====
    // Create participation record first so we have an ID for the scratch card
    const participation = new CustomerParticipation({
      campaign_id: campaignId,
      merchant_id: campaign.merchantId,
      store_id: matchedStoreId,
      matched_store_id: matchedStoreId,
      matched_store_name: matchedStoreName,
      // null when there's no GPS position to measure from
      distance_from_store: distanceFromStore,
      range_id: rangeId,
      // Name, mobile and consent are added when the customer claims the reward.
      customer_email: "",
      customer_consent: false,
      device_id: deviceId,
      bill_amount: billAmount,
      customer_latitude: custLat,
      customer_longitude: custLng,
      location_source: locationSource,
      location_city: locationCity,
      is_repeat_customer: false,
      handled_by_staff_id: handledByStaffId,
      status: "verified",
      expires_at: new Date(Date.now() + 5 * 60 * 1000),
    });

    const savedParticipation = await participation.save();

    // ===== CREATE SCRATCH CARD WITH PARTICIPATION ID =====
    // Now create scratch card with the participation ID
    const scratchCard = new ScratchCardRecord({
      campaign_id: campaignId,
      merchant_id: campaign.merchantId,
      store_id: matchedStoreId,
      range_id: rangeId,
      // Which reward's stock a redemption of this card draws from. Null for
      // rewards saved before ids existed (treated as unlimited).
      reward_id: selectedRewardRaw.rewardId ? String(selectedRewardRaw.rewardId) : null,
      customer_participation_id: savedParticipation._id,  // REQUIRED - set during creation
      reward_type: selectedReward.reward_type,
      reward_value: selectedReward.reward_value,
      reward_image: selectedReward.reward_image || null,
      reward_description: selectedReward.reward_description,
      status: "generated",
      expires_at: new Date(Date.now() + 5 * 60 * 1000),
    });

    const savedScratchCard = await scratchCard.save();

    // Update participation with scratch card ID
    savedParticipation.scratch_card_id = savedScratchCard._id;
    await savedParticipation.save();

    console.log("✅ Participation created successfully:", {
      participationId: savedParticipation._id,
      campaignId: savedParticipation.campaign_id,
      matchedStore: matchedStoreName,
      distance: distanceFromStore,
    });

    // ===== RESPONSE =====
    const participationIdString = savedParticipation._id.toString();
    const scratchCardIdString = savedScratchCard._id.toString();

    console.log("📤 Response being sent:", {
      participationId: participationIdString,
      scratchCardId: scratchCardIdString,
      participationExists: !!savedParticipation._id,
      participationDBId: savedParticipation._id,
    });

    const response = {
      participation: {
        _id: savedParticipation._id,
        campaignId: savedParticipation.campaign_id,
        storeId: savedParticipation.store_id,
        matchedStoreId: savedParticipation.matched_store_id,
        matchedStoreName: savedParticipation.matched_store_name,
        distanceFromStore: savedParticipation.distance_from_store,
        billAmount: savedParticipation.bill_amount,
        status: savedParticipation.status,
        createdAt: savedParticipation.createdAt,
      },
      scratchCardId: scratchCardIdString,
      participationId: participationIdString,
      expiresAt: savedParticipation.expires_at,
      reward: {
        rewardId: selectedReward._id?.toString() || '',
        rewardName: selectedReward.reward_name || 'Special Offer',
        couponCode: selectedReward.coupon_code || '',
        description: selectedReward.reward_description || '',
        expiryDate: selectedReward.expiry_date || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        type: selectedReward.reward_type || 'coupon',
        value: selectedReward.reward_value || 0,
      },
      rewardScreenUrl: `/customer/campaign/${campaign._id}/scratch/${participationIdString}`,
    };

    console.log("✅ Successfully created participation:", {
      participationId: participationIdString,
      status: savedParticipation.status,
    });

    return reply(
      { success: true, data: response },
      { status: 201 },
    );
  } catch (error) {
    console.error("❌ Error in participate endpoint:", {
      message: error.message,
      stack: error.stack,
      name: error.name,
    });

    if (error instanceof SyntaxError) {
      return reply(
        { success: false, error: "Invalid JSON in request body", data: null },
        { status: 400 },
      );
    }

    return reply(
      {
        success: false,
        error: error.message || "Internal server error",
        data: null,
      },
      { status: 500 },
    );
  }
}
