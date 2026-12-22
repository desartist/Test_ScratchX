import { connectDB } from "@/lib/connectDB";
import { getLoginToken } from "@/lib/auth";
import Account from "@/models/accountModel";
import { logAction } from "@/lib/services/auditLogService";
import { SOCIAL_PLATFORMS, normalizeSocialLinks } from "@/lib/brandLinks";

// The retailer's social links (Settings → Social Media), shown to their
// customers on the Instant Win reward screens. Only the business owner
// (Merchant) sets them; store accounts share the owner's.

const emptyLinks = () => Object.fromEntries(SOCIAL_PLATFORMS.map(({ id }) => [id, null]));

function currentLinks(account) {
  const saved = account.socialLinks || {};
  return Object.fromEntries(SOCIAL_PLATFORMS.map(({ id }) => [id, saved[id] || null]));
}

export async function GET() {
  await connectDB();

  const account = await getLoginToken();
  if (!account) {
    return Response.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  if (account.role !== "Merchant") {
    return Response.json({ success: true, socialLinks: emptyLinks() });
  }
  // From the database, not the login (cached for a few seconds), so a page
  // reload right after saving shows what was saved.
  const fresh = await Account.findById(account._id).select("socialLinks").lean();
  return Response.json({ success: true, socialLinks: currentLinks(fresh || account) });
}

export async function PUT(req) {
  await connectDB();

  const account = await getLoginToken();
  if (!account) {
    return Response.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (account.role !== "Merchant") {
    return Response.json(
      { success: false, error: "Only the business owner can set social media links" },
      { status: 403 }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ success: false, error: "Invalid request" }, { status: 400 });
  }

  const { links, error, field } = normalizeSocialLinks(body || {});
  if (error) {
    return Response.json({ success: false, error, field }, { status: 400 });
  }

  const updated = await Account.findByIdAndUpdate(
    account._id,
    { socialLinks: links },
    { new: true, runValidators: true }
  );

  const ip = req.headers.get("x-forwarded-for") || "unknown";
  await logAction(account._id, "SOCIAL_LINKS_UPDATE", {
    ip,
    metadata: Object.fromEntries(SOCIAL_PLATFORMS.map(({ id }) => [id, !!links[id]])),
  });

  return Response.json({
    success: true,
    message: "Social media links updated",
    socialLinks: currentLinks(updated),
  });
}
