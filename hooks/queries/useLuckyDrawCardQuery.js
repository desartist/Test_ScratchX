"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuthContext } from "@/components/auth/AuthContext";
import { api } from "@/lib/luckyDraw/clientApi";

/**
 * The retailer's one active Lucky Draw (GET /api/lucky-draws/active), shared by the dashboard's QR card,
 * Plan & Usage and the messages about entries. `enabled: false` only reads what another one loaded.
 */
export function useLuckyDrawCardQuery({ enabled = true, ...options } = {}) {
  const { account } = useAuthContext();
  const accountId = account?.id || account?._id;
  return useQuery({
    queryKey: ["lucky-draw-card", accountId],
    queryFn: () => api("/api/lucky-draws/active"),
    enabled: enabled && !!accountId,
    // Always the draw as it is now: it may just have been started, paused or switched on another page.
    staleTime: 0,
    ...options,
  });
}
