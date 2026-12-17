"use client";

// Approval requests (app/api/approvals). Every key starts with "approvals"; a change
// also refreshes the network screens, since an executed request moves accounts.
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";

async function getJson(url) {
  const res = await fetch(url, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export function useApprovalsQuery(params = {}, { enabled = true } = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  return useQuery({
    queryKey: ["approvals", "list", params],
    queryFn: () => getJson(`/api/approvals?${search}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useApprovalQuery(id) {
  return useQuery({ queryKey: ["approvals", "item", id], queryFn: () => getJson(`/api/approvals/${id}`), enabled: !!id });
}

export function useApprovalTypesQuery() {
  return useQuery({ queryKey: ["approvals", "types"], queryFn: () => getJson("/api/approvals/types"), staleTime: 10 * 60 * 1000 });
}

/** Menu badge counts; polls gently while the page is open. */
export function useApprovalCountsQuery(enabled) {
  return useQuery({
    queryKey: ["approvals", "counts"],
    queryFn: () => getJson("/api/approvals/counts"),
    enabled: !!enabled,
    refetchInterval: 60 * 1000,
  });
}

/** mutate({ method, url, body }) for create, edit and every action. */
export function useApprovalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ method = "POST", url, body }) => {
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
      queryClient.invalidateQueries({ queryKey: ["approvals"] });
      queryClient.invalidateQueries({ queryKey: ["sd-network"] });
      queryClient.invalidateQueries({ queryKey: ["admin-network"] });
    },
  });
}
