"use client";

import { notFound } from "next/navigation";
import { LUCKY_DRAW_ADDON_ENABLED, LUCKY_DRAW_ENABLED } from "@/lib/featureFlags";

// Every Lucky Draw page renders through this, so the routes 404 while the feature is hidden.
// `addon`: a page of the Lucky Draw add-on, hidden until that is switched on too.
export default function FlagGate({ addon = false, children }) {
  if (!LUCKY_DRAW_ENABLED || (addon && LUCKY_DRAW_ADDON_ENABLED !== true)) notFound();
  return children;
}
