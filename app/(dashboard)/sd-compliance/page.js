"use client";

// Super Distributor: compliance flags on them and their distributors, and this month's
// Compliance score (P1 step 11). They can flag one of their distributors; only ScratchX resolves.
import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import AdminModal, { Field } from "@/components/network/AdminModal";
import ComplianceFlags from "@/components/network/ComplianceFlags";
import { useViewingAs, ReadOnlyBanner, Tabs, Tile, formatNumber, monthLong } from "@/components/network/SdShared";
import { useSdDistributorsQuery } from "@/hooks/queries/useSdNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

async function call(url, body) {
  const res = await fetch(url, { method: body ? "POST" : "GET", credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

export default function SuperDistributorCompliancePage() {
  const as = useViewingAs();
  const [status, setStatus] = useState("open");
  const [raising, setRaising] = useState(false);
  const client = useQueryClient();
  const qs = new URLSearchParams({ status, ...(as ? { superDistributorId: as } : {}) });
  const { data, error } = useQuery({ queryKey: ["sd-compliance", status, as || ""], queryFn: () => call(`/api/super-distributor/compliance-flags?${qs}`) });
  const raise = useMutation({
    mutationFn: (body) => call("/api/super-distributor/compliance-flags", body),
    onSuccess: () => {
      setRaising(false);
      client.invalidateQueries({ queryKey: ["sd-compliance"] });
    },
  });
  const sc = data?.score;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Compliance</h1>
            <p>Flags on you and your distributors. ScratchX resolves them; open flags lower your Compliance score.</p>
          </div>
          {!as && (
            <div className={styles.headerActions}>
              <button type="button" className={styles.primaryButton} onClick={() => setRaising(true)}>
                <Plus size={16} /> Flag a distributor
              </button>
            </div>
          )}
        </div>
        <ReadOnlyBanner as={as} />
        {error && <div className={styles.error}>{error.message}</div>}
        {sc && (
          <div className={styles.tiles}>
            <Tile value={`${sc.score}`} label={`Compliance score, ${monthLong(sc.month)}`} />
            <Tile value={formatNumber(sc.openFlags.high + sc.openFlags.medium + sc.openFlags.low)} label={`Open flags (${sc.openFlags.high} high, ${sc.openFlags.medium} medium, ${sc.openFlags.low} low)`} />
            <Tile value={formatNumber(sc.policyRejections)} label="Requests rejected for policy this month" />
            <Tile value={formatNumber(sc.documentsRejected)} label="Documents rejected this month" />
          </div>
        )}
        <Tabs
          label="Status"
          active={status}
          onChange={setStatus}
          tabs={[
            { id: "open", label: "Open" },
            { id: "resolved", label: "Resolved" },
            { id: "all", label: "All" },
          ]}
        />
        <section className={styles.card}>{!data ? !error && <div className={styles.empty}>Loading…</div> : <ComplianceFlags flags={data.flags} />}</section>
      </div>
      {raising && <RaiseModal onClose={() => setRaising(false)} onSubmit={(b) => raise.mutate(b)} submitting={raise.isPending} error={raise.error?.message} />}
    </div>
  );
}

function RaiseModal({ onClose, onSubmit, submitting, error }) {
  const distributors = useSdDistributorsQuery({});
  const [f, setF] = useState({ accountId: "", type: "complaint", severity: "medium", title: "", details: "" });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <AdminModal title="Flag a distributor" onClose={onClose} submitLabel="Raise flag" submitting={submitting} canSubmit={!!f.accountId && !!f.title.trim()} error={error} onSubmit={() => onSubmit(f)}>
      <Field label="Distributor" id="cf-d">
        <select id="cf-d" className={styles.select} value={f.accountId} onChange={set("accountId")}>
          <option value="">Choose</option>
          {(distributors.data || []).map((d) => (
            <option key={d._id} value={d._id}>
              {d.companyName || d.name}
            </option>
          ))}
        </select>
      </Field>
      <div className={styles.grid2}>
        <Field label="Kind" id="cf-type">
          <select id="cf-type" className={styles.select} value={f.type} onChange={set("type")}>
            <option value="complaint">Complaint</option>
            <option value="out_of_territory">Outside territory</option>
            <option value="expired_documents">Expired documents</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Severity" id="cf-sev">
          <select id="cf-sev" className={styles.select} value={f.severity} onChange={set("severity")}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </Field>
      </div>
      <Field label="What is the issue" id="cf-title">
        <input id="cf-title" className={styles.input} maxLength={200} value={f.title} onChange={set("title")} />
      </Field>
      <Field label="Details (optional)" id="cf-details" hint="ScratchX sees this when resolving it.">
        <textarea id="cf-details" className={styles.input} rows={3} maxLength={3000} value={f.details} onChange={set("details")} />
      </Field>
    </AdminModal>
  );
}
