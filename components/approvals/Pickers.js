"use client";

// Account pickers for the New request form. A Super Distributor picks from their network
// (app/api/super-distributor/*); a Distributor from their own retailers and Sales Executives.
import React, { useState } from "react";
import { useSdDistributorsQuery, useSdRetailersQuery, useSdSalesExecutivesQuery, useSdTerritoriesQuery, useSdLeadsQuery } from "@/hooks/queries/useSdNetworkQuery";
import { useLeadsQuery } from "@/hooks/queries/useLeadsQuery";
import { useDistributorMerchantsQuery } from "@/hooks/queries/useDistributorMerchantsQuery";
import { useSalesExecutivesQuery } from "@/hooks/queries/useSalesExecutivesQuery";
import { Field } from "@/components/network/AdminModal";
import styles from "@/components/network/adminNetwork.module.css";

function Select({ id, label, value, onChange, options, loading, placeholder, hint, exclude }) {
  const shown = (options || []).filter((o) => o.value !== exclude);
  return (
    <Field label={label} id={id} hint={hint}>
      <select id={id} className={styles.select} value={value || ""} onChange={(e) => onChange(e.target.value)} disabled={loading}>
        <option value="">{loading ? "Loading…" : placeholder}</option>
        {shown.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function DistributorPicker({ id = "pick-distributor", label = "Distributor", value, onChange, exclude, activeOnly = false }) {
  const { data, isPending } = useSdDistributorsQuery({});
  const options = (data || [])
    .filter((d) => !activeOnly || d.status === "active")
    .map((d) => ({ value: String(d._id), label: `${d.companyName || d.name}${d.status !== "active" ? ` (${d.status})` : ""}` }));
  return <Select id={id} label={label} value={value} onChange={onChange} options={options} loading={isPending} placeholder="Choose a distributor" exclude={exclude} />;
}

export function FreeTerritoryPicker({ id = "pick-territory", label = "Territory", value, onChange, hint }) {
  const { data, isPending } = useSdTerritoriesQuery();
  const options = (data || [])
    .filter((t) => t.status === "active" && !t.distributor)
    .map((t) => ({ value: String(t._id), label: `${t.name} — ${[t.cities.map((c) => c.name).join(", "), t.pincodes.length ? `${t.pincodes.length} pincodes` : ""].filter(Boolean).join(" · ")}` }));
  return <Select id={id} label={label} value={value} onChange={onChange} options={options} loading={isPending} placeholder="No territory" hint={hint} />;
}

function useSdRetailerOptions({ q }) {
  const { data, isPending } = useSdRetailersQuery({ q, limit: 50 });
  return { options: (data?.retailers || []).map((r) => ({ value: String(r._id), label: `${r.businessName}${r.city ? `, ${r.city}` : ""}${r.status !== "active" ? ` (${r.status})` : ""}` })), isPending };
}

function useDistributorRetailerOptions({ q }) {
  const { data, isPending } = useDistributorMerchantsQuery({ search: q, limit: 50 });
  return {
    options: (data?.merchants || []).map((m) => ({ value: String(m._id), label: `${m.profile?.storeName || m.name || m.email}${m.status !== "active" ? ` (${m.status})` : ""}` })),
    isPending,
  };
}

function RetailerSelect({ role, q, ...rest }) {
  // One hook per component, so the role decides which component renders.
  const Source = role === "Distributor" ? DistributorRetailerSource : SdRetailerSource;
  return <Source q={q} {...rest} />;
}
function SdRetailerSource({ q, ...rest }) {
  const { options, isPending } = useSdRetailerOptions({ q });
  return <Select {...rest} options={options} loading={isPending} placeholder="Choose a retailer" />;
}
function DistributorRetailerSource({ q, ...rest }) {
  const { options, isPending } = useDistributorRetailerOptions({ q });
  return <Select {...rest} options={options} loading={isPending} placeholder="Choose a retailer" />;
}

export function RetailerPicker({ role, id = "pick-retailer", label = "Retailer", value, onChange, lockedLabel }) {
  const [q, setQ] = useState("");
  // Opened from a retailer's row: show which one, no picker.
  if (lockedLabel) {
    return (
      <Field label={label} id={id}>
        <input id={id} className={styles.input} value={lockedLabel} readOnly />
      </Field>
    );
  }
  return (
    <div className={styles.field}>
      <input className={styles.input} placeholder="Search retailers" aria-label="Search retailers" value={q} onChange={(e) => setQ(e.target.value)} />
      <RetailerSelect role={role} q={q.trim()} id={id} label={label} value={value} onChange={onChange} />
    </div>
  );
}

function SdExecutiveSource(props) {
  const { data, isPending } = useSdSalesExecutivesQuery({});
  const options = (data || []).map((e) => ({ value: String(e._id), label: `${e.name} — ${e.distributor?.name || ""}${e.status !== "active" ? ` (${e.status})` : ""}` }));
  return <Select {...props} options={options} loading={isPending} placeholder="Choose a Sales Executive" />;
}
function DistributorExecutiveSource(props) {
  const { data, isPending } = useSalesExecutivesQuery();
  const options = (data?.executives || []).map((e) => ({ value: String(e._id), label: `${e.name}${e.status !== "active" ? ` (${e.status})` : ""}` }));
  return <Select {...props} options={options} loading={isPending} placeholder="Choose a Sales Executive" />;
}

export function SalesExecutivePicker({ role, id = "pick-executive", label = "Sales Executive", value, onChange }) {
  const Source = role === "Distributor" ? DistributorExecutiveSource : SdExecutiveSource;
  return <Source id={id} label={label} value={value} onChange={onChange} />;
}

// Leads (LEAD_MERGE, P1 step 12): a Super Distributor searches their network's leads; a Distributor its own.
function SdLeadSource({ q, ...rest }) {
  const { data, isPending } = useSdLeadsQuery({ q, limit: 50 });
  const options = (data?.leads || []).map((l) => ({ value: String(l._id), label: `${l.businessName}${l.city ? `, ${l.city}` : ""} · ${l.status}${l.distributor?.name ? ` · ${l.distributor.name}` : ""}` }));
  return <Select {...rest} options={options} loading={isPending} placeholder="Choose a lead" />;
}
function DistributorLeadSource({ q, ...rest }) {
  const { data, isPending } = useLeadsQuery({ search: q, limit: 50, page: 1 });
  const options = (data?.leads || []).map((l) => ({ value: String(l._id), label: `${l.businessName}${l.city ? `, ${l.city}` : ""} · ${l.status}` }));
  return <Select {...rest} options={options} loading={isPending} placeholder="Choose a lead" />;
}
export function LeadPicker({ role, id = "pick-lead", label = "Lead", value, onChange, exclude }) {
  const [q, setQ] = useState("");
  const Source = role === "Distributor" ? DistributorLeadSource : SdLeadSource;
  return (
    <div className={styles.field}>
      <input className={styles.input} placeholder="Search leads" aria-label={`Search: ${label}`} value={q} onChange={(e) => setQ(e.target.value)} />
      <Source q={q.trim()} id={id} label={label} value={value} onChange={onChange} exclude={exclude} />
    </div>
  );
}
