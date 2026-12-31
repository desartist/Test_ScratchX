"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { LUCKY_DRAW_ADDON_ENABLED } from "@/lib/featureFlags";
import { ADDON_PATH, LoadingScreen } from "./AddonScreens";

// Can create draws. "unavailable" means no offer is set up, so the plan alone decides, as before.
const READY = ["unlimited", "active", "no_credits", "unavailable"];

function Check({ children }) {
  const router = useRouter();
  const { data, error } = useLuckyDrawAddonQuery();
  const send = !!data && !READY.includes(data.state);
  useEffect(() => {
    if (send) router.replace(ADDON_PATH);
  }, [send, router]);
  // If it can't be checked the page opens; the server still refuses a draw without the add-on.
  return error || (data && !send) ? children : <LoadingScreen />;
}

/**
 * Around the "new draw" page: a retailer who hasn't activated the add-on goes there first, instead of
 * filling in a whole draw that can't be saved.
 */
export default function NeedsAddon({ children }) {
  return LUCKY_DRAW_ADDON_ENABLED === true ? <Check>{children}</Check> : children;
}
