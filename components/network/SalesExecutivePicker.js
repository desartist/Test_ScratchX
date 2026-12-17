"use client";

// "Which Sales Executive owns this retailer?" on the retailer page. The Distributor picks
// one of its active Sales Executives (the server checks they belong to it); everyone else
// sees the name. Shown only while Sales Executives are switched on (SALES_EXECUTIVE_ENABLED).
import React from "react";
import { useSalesExecutivesQuery } from "@/hooks/queries/useSalesExecutivesQuery";
import { useAssignSalesExecutiveMutation } from "@/hooks/queries/useDistributorMerchantDetailQuery";

export default function SalesExecutivePicker({ merchantId, current, className, labelClassName }) {
  const { data, isPending } = useSalesExecutivesQuery();
  const mutation = useAssignSalesExecutiveMutation();
  const executives = (data?.executives || []).filter((e) => e.status === "active" || String(e._id) === String(current?._id));
  const value = current?._id ? String(current._id) : "";

  return (
    <div>
      <label className={labelClassName} htmlFor="retailer-sales-executive">
        Sales Executive
      </label>
      <select
        id="retailer-sales-executive"
        className={className}
        value={value}
        disabled={isPending || mutation.isPending}
        onChange={(e) => mutation.mutate({ id: merchantId, salesExecutiveId: e.target.value || null })}
      >
        <option value="">{isPending ? "Loading…" : "Not assigned"}</option>
        {executives.map((e) => (
          <option key={e._id} value={String(e._id)}>
            {e.name}
          </option>
        ))}
      </select>
      {mutation.error && (
        <p role="alert" style={{ margin: "6px 0 0", color: "#b91c1c", fontSize: 12 }}>
          {mutation.error.message}
        </p>
      )}
    </div>
  );
}
