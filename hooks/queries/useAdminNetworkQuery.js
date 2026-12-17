"use client";

// Super_Admin network screens: Super Distributors, regions and territories.
// Every key starts with "admin-network", so one invalidation refreshes them all
// after any change.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

const ROOT = "admin-network";

async function getJson(url) {
  const res = await fetch(url, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export function useAdminSuperDistributorsQuery({ q = "", status = "" } = {}) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  return useQuery({
    queryKey: [ROOT, "super-distributors", q, status],
    queryFn: () => getJson(`/api/admin/super-distributors?${params}`),
  });
}

export function useAdminSuperDistributorQuery(id) {
  return useQuery({
    queryKey: [ROOT, "super-distributor", id],
    queryFn: () => getJson(`/api/admin/super-distributors/${id}`),
    enabled: !!id,
  });
}

export function useAdminRegionsQuery() {
  return useQuery({ queryKey: [ROOT, "regions"], queryFn: () => getJson("/api/admin/regions") });
}

export function useAdminRegionQuery(id) {
  return useQuery({
    queryKey: [ROOT, "region", id],
    queryFn: () => getJson(`/api/admin/regions/${id}`),
    enabled: !!id,
  });
}

/** One mutation for every network write: mutate({ method, url, body }). */
export function useAdminNetworkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ method, url, body }) => {
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Something went wrong");
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [ROOT] });
      // The Distributors list shows who sits under whom.
      queryClient.invalidateQueries({ queryKey: ["admin-distributors"] });
    },
  });
}
