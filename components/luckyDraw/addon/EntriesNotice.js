"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, CircleSlash } from "lucide-react";
import { useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { useLuckyDrawCardQuery } from "@/hooks/queries/useLuckyDrawCardQuery";
import { LUCKY_DRAW_ADDON_ENABLED } from "@/lib/featureFlags";
import { entriesMessage } from "@/lib/luckyDraw/addonText";
import { USAGE_PATH } from "./AddonScreens";
import u from "./usage.module.css";

/** The message with where to go about it: { href, label }, or null. */
export function EntriesNoticeView({ message, action }) {
  const Icon = message.tone === "few" ? AlertTriangle : CircleSlash;
  return (
    <div className={`${u.message} ${message.tone === "few" ? "" : u.messageNone}`} role="status">
      <Icon size={20} aria-hidden="true" />
      <strong>{message.text}</strong>
      {action && <Link href={action.href}>{action.label}<ChevronRight size={16} aria-hidden="true" /></Link>}
    </div>
  );
}

export function Notice({ on = null }) {
  const { data } = useLuckyDrawAddonQuery();
  // The dashboard's QR card already says so when its draw has no entries left. This only reads what
  // that card loaded; it never asks the server itself.
  const { data: card } = useLuckyDrawCardQuery({ enabled: false });
  const message = entriesMessage(data);
  if (!message || (on === "dashboard" && message.tone === "none" && card?.state === "open")) return null;
  return <EntriesNoticeView message={message} action={{ href: USAGE_PATH, label: "View Plan & Usage" }} />;
}

/** "Only 20 free entries left", "You've used all 100 free entries"… for who activated the add-on; otherwise nothing. */
export default function EntriesNotice(props) {
  return LUCKY_DRAW_ADDON_ENABLED === true ? <Notice {...props} /> : null;
}
