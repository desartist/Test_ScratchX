import { connectDB } from "@/lib/connectDB";
import { getLoginToken } from "@/lib/auth";
import Account from "@/models/accountModel";
import { logAction } from "@/lib/services/auditLogService";
import { LUCKY_DRAW_ADDON_ENABLED } from "@/lib/featureFlags";
import { tenDigitPhone } from "@/lib/accountPhone";
import { errorResponse, fail } from "@/lib/luckyDraw/response";
import { checkAccountCode, codeSession, spendAccountCode } from "@/lib/services/accountCodeService";

/**
 * The fields that change the mobile number. With the Lucky Draw add-on on, a new number is only saved
 * with the code sent to it (POST /api/settings/profile/phone-code), because the add-on trusts it.
 * Returns { set } or { refused: Response }.
 */
async function phoneUpdate(req, account, phone, phoneCode) {
  if (LUCKY_DRAW_ADDON_ENABLED !== true) return { set: { phone: phone.trim() } };
  const number = tenDigitPhone(phone);
  if (!number) return { refused: fail("Enter a 10-digit mobile number", 400) };
  if (number === tenDigitPhone(account.phone)) return { set: {} };
  if (!phoneCode) return { refused: fail("Enter the code we send to your new mobile number", 409, "PHONE_CODE_REQUIRED") };
  try {
    const checked = await checkAccountCode({ accountId: account._id, phone: number, purpose: "phone_change", reference: number, sessionId: codeSession(req), code: phoneCode });
    await spendAccountCode(checked);
  } catch (error) {
    return { refused: errorResponse(error) };
  }
  // Saved the way this account's number was, because signing in with a code looks it up as saved.
  const plain = /^\d{10}$/.test(account.phone || "");
  return { set: { phone: plain ? number : `+91${number}`, isPhoneVerified: true, phoneVerifiedAt: new Date() } };
}

export async function GET(req) {
  await connectDB();

  const account = await getLoginToken();
  if (!account) {
    return Response.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  return Response.json({
    success: true,
    profile: {
      name: account.name || "",
      firstName: account.firstName || "",
      lastName: account.lastName || "",
      email: account.email,
      phone: account.phone || "",
      businessType: account.profile?.businessType || "",
      profileImage: account.profileImage || null,
    },
  });
}

export async function PUT(req) {
  await connectDB();

  const account = await getLoginToken();
  if (!account) {
    return Response.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const body = await req.json();
  const { name, firstName, lastName, phone, phoneCode, businessType } = body;

  // Validate
  if (!name && !firstName && !lastName && !phone && !businessType) {
    return Response.json(
      { success: false, error: "At least one field required" },
      { status: 400 }
    );
  }

  // Update account
  const updateData = {};
  if (name) updateData.name = name.trim();
  if (firstName) updateData.firstName = firstName.trim();
  if (lastName) updateData.lastName = lastName.trim();
  if (phone) {
    const { set, refused } = await phoneUpdate(req, account, String(phone), phoneCode);
    if (refused) return refused;
    Object.assign(updateData, set);
  }
  if (businessType) {
    if (!updateData.profile) updateData.profile = {};
    updateData.profile.businessType = businessType.trim();
  }

  const updated = await Account.findByIdAndUpdate(
    account._id,
    updateData,
    { new: true, runValidators: true }
  );

  // Log action
  const ip = req.headers.get("x-forwarded-for") || "unknown";
  await logAction(account._id, "PROFILE_UPDATE", {
    ip,
    metadata: { updatedFields: Object.keys(updateData) },
  });

  return Response.json({
    success: true,
    message: "Profile updated successfully",
    profile: {
      name: updated.name || "",
      firstName: updated.firstName || "",
      lastName: updated.lastName || "",
      email: updated.email,
      phone: updated.phone || "",
      businessType: updated.profile?.businessType || "",
    },
  });
}
