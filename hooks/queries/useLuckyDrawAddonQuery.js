"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuthContext } from "@/components/auth/AuthContext";
import { api } from "@/lib/luckyDraw/clientApi";

export const luckyDrawAddonQueryKey = (accountId) => ["lucky-draw-addon", accountId];

/** Where the business stands with the Lucky Draw add-on (GET /api/lucky-draws/addon). */
export function useLuckyDrawAddonQuery({ enabled = true } = {}) {
  const { account } = useAuthContext();
  const accountId = account?.id || account?._id;
  return useQuery({
    queryKey: luckyDrawAddonQueryKey(accountId),
    queryFn: () => api("/api/lucky-draws/addon"),
    enabled: enabled && !!accountId,
    // It may have been activated, or the offer closed, since the last page.
    staleTime: 0,
    // Customers enter while the page is open in another tab.
    refetchOnWindowFocus: true,
    // A refusal (not the owner, signed out) stays a refusal.
    retry: (count, error) => count < 1 && !(error.status >= 400 && error.status < 500),
  });
}
