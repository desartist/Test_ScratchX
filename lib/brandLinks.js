// A retailer's own social pages (Account.socialLinks), set by the retailer in
// Settings → Social Media and shown to their customers as "Follow us for
// offers & updates" on the Instant Win reward screens.
//
// Links are shown to the public, so each must be an https URL on that
// platform's own site — a retailer (or anyone who took over their account)
// can't use the row to send customers to some other website.

export const SOCIAL_PLATFORMS = [
  {
    id: "instagram",
    label: "Instagram",
    hosts: ["instagram.com", "www.instagram.com", "m.instagram.com"],
    example: "https://instagram.com/yourstore",
  },
  {
    id: "youtube",
    label: "YouTube",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"],
    example: "https://youtube.com/@yourstore",
  },
  {
    id: "facebook",
    label: "Facebook",
    hosts: ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.com", "www.fb.com"],
    example: "https://facebook.com/yourstore",
  },
];

export const SOCIAL_LINK_MAX_LENGTH = 300;

/**
 * Checks one link as typed by the retailer.
 * Blank → { value: null }. "instagram.com/abc" is accepted and stored as
 * "https://instagram.com/abc". Anything else that isn't a page on the
 * platform's site → { error }.
 */
export function normalizeSocialLink(platformId, raw) {
  const platform = SOCIAL_PLATFORMS.find((p) => p.id === platformId);
  if (!platform) return { error: "Unknown social platform" };

  const input = typeof raw === "string" ? raw.trim() : "";
  if (!input) return { value: null };
  if (input.length > SOCIAL_LINK_MAX_LENGTH) {
    return { error: `${platform.label} link is too long` };
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return { error: `Enter a valid ${platform.label} link, e.g. ${platform.example}` };
  }

  const host = url.hostname.toLowerCase();
  const isHttp = url.protocol === "https:" || url.protocol === "http:";
  const hasPage = url.pathname.replace(/\/+$/, "").length > 0;
  if (!isHttp || url.username || url.password || !platform.hosts.includes(host) || !hasPage) {
    return { error: `Enter your ${platform.label} page link, e.g. ${platform.example}` };
  }

  url.protocol = "https:";
  return { value: url.toString() };
}

/** Normalizes all three links; returns { links } or { error } (the first problem). */
export function normalizeSocialLinks(input = {}) {
  const links = {};
  for (const { id } of SOCIAL_PLATFORMS) {
    const { value, error } = normalizeSocialLink(id, input?.[id]);
    if (error) return { error, field: id };
    links[id] = value;
  }
  return { links };
}

/**
 * The saved links as the list the customer pages render: only platforms with
 * a valid link, in a fixed order. Re-checks each link, so a bad value in the
 * database is never shown.
 */
export function toSocialLinkList(socialLinks) {
  return SOCIAL_PLATFORMS.flatMap(({ id, label }) => {
    const { value } = normalizeSocialLink(id, socialLinks?.[id]);
    return value ? [{ id, label: `Follow on ${label}`, href: value }] : [];
  });
}
