"use client";

// Super Distributor network reads (app/api/super-distributor/*). `as` is the
// Super Distributor a Super_Admin is viewing read-only (?superDistributorId=);
// a Super Distributor leaves it empty and the server uses their own network.
import { useQuery, keepPreviousData } from "@tanstack/react-query";

function url(path, params = {}, as) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, value);
  if (as) search.set("superDistributorId", as);
  const qs = search.toString();
  return `/api/super-distributor/${path}${qs ? `?${qs}` : ""}`;
}

async function getJson(path, params, as) {
  const res = await fetch(url(path, params, as), { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

// The key is the API path (so each distributor id gets its own entry), the viewed
// Super Distributor, and the filters.
const useSd = (path, params, as, options = {}) =>
  useQuery({ queryKey: ["sd-network", path, as || "", params], queryFn: () => getJson(path, params, as), ...options });

export const useSdDistributorsQuery = (params, as) => useSd("network/distributors", params, as);
export const useSdDistributorQuery = (id, as) => useSd(`network/distributors/${id}`, {}, as, { enabled: !!id });
export const useSdSalesExecutivesQuery = (params, as) => useSd("network/sales-executives", params, as);
export const useSdRetailersQuery = (params, as) =>
  useSd("network/retailers", params, as, { placeholderData: keepPreviousData });
export const useSdLeadsQuery = (params, as) => useSd("network/leads", params, as, { placeholderData: keepPreviousData });
export const useSdRegionQuery = (as) => useSd("region", {}, as);
export const useSdTerritoriesQuery = (as) => useSd("territories", {}, as);
export const useSdDashboardQuery = (period, as) => useSd("dashboard", { period }, as, { placeholderData: keepPreviousData });
export const useSdRevenueQuery = (period, as) => useSd("revenue", { period }, as, { placeholderData: keepPreviousData });
export const useSdScorecardQuery = (month, as) => useSd("scorecard", { month }, as, { placeholderData: keepPreviousData });
export const useSdTargetsQuery = (month, as) => useSd("targets", { month }, as, { placeholderData: keepPreviousData });
export const useSdLeadFunnelQuery = (as) => useSd("leads/funnel", {}, as);
export const useSdCampaignsQuery = (params, as) => useSd("campaigns", params, as, { placeholderData: keepPreviousData });
