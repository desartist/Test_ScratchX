"use client";

// ScratchX: every compliance flag (P1 step 11). Filter, resolve (with a note), or raise a flag on
// any Distributor or Super Distributor. Each action is audited with the reason.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import AdminModal, { Field } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import ComplianceFlags, { FLAG_TYPE_LABELS } from "@/components/network/ComplianceFlags";
import { Tabs } from "@/components/network/SdShared";
import { useAdminNetworkMutation, useAdminSuperDistributorsQuery } from "@/hooks/queries/useAdminNetworkQuery";
import { useAdminDistributorsQuery } from "@/hooks/queries/useAdminDistributorsQuery";
import styles from "@/components/network/adminNetwork.module.css";

async function get(url) {
  const res = await fetch(url, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export default function AdminCompliancePage() {
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [sd, setSd] = useState("");
  const [modal, setModal] = useState(null);
  const mutation = useAdminNetworkMutation();
  const sds = useAdminSuperDistributorsQuery({});
  const qs = new URLSearchParams({ status, ...(type ? { type } : {}), ...(sd ? { superDistributorId: sd } : {}) });
  const { data, error } = useQuery({ queryKey: ["admin-network", "compliance", status, type, sd], queryFn: () => get(`/api/admin/compliance-flags?${qs}`) });
  const close = () => {
    setModal(null);
    mutation.reset();
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Compliance</h1>
            <p>Flags on distributors and Super Distributors, raised automatically, by Super Distributors or by ScratchX. Only ScratchX resolves them.</p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.primaryButton} onClick={() => setModal({ kind: "raise" })}>
              <Plus size={16} /> Raise a flag
            </button>
          </div>
        </div>
        <Tabs label="Status" active={status} onChange={setStatus} tabs={[{ id: "open", label: "Open" }, { id: "resolved", label: "Resolved" }, { id: "all", label: "All" }]} />
        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Kind" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All kinds</option>
              {Object.entries(FLAG_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Network" value={sd} onChange={(e) => setSd(e.target.value)}>
              <option value="">All networks</option>
              {(sds.data || []).map((x) => (
                <option key={x._id} value={x._id}>
                  {x.profile?.companyName || x.name}
                </option>
              ))}
            </select>
            {data && (
              <span className={styles.muted}>
                Open: {data.open.high} high · {data.open.medium} medium · {data.open.low} low
              </span>
            )}
          </div>
          {error ? <div className={styles.error}>{error.message}</div> : !data ? <div className={styles.empty}>Loading…</div> : <ComplianceFlags flags={data.flags} showNetwork onResolve={(f) => setModal({ kind: "resolve", flag: f })} />}
        </section>
      </div>
      {modal?.kind === "resolve" && <ResolveModal flag={modal.flag} onClose={close} onRun={(req) => mutation.mutate(req, { onSuccess: close })} submitting={mutation.isPending} error={mutation.error?.message} />}
      {modal?.kind === "raise" && <RaiseModal sds={sds.data || []} onClose={close} onRun={(req) => mutation.mutate(req, { onSuccess: close })} submitting={mutation.isPending} error={mutation.error?.message} />}
    </div>
  );
}

function ResolveModal({ flag, onClose, onRun, submitting, error }) {
  const [reason, setReason] = useState("");
  return (
    <AdminModal title={`Resolve: ${flag.title}`} onClose={onClose} submitLabel="Resolve" submitting={submitting} canSubmit={!!reason.trim()} error={error} onSubmit={() => onRun({ method: "PATCH", url: `/api/admin/compliance-flags/${flag._id}`, body: { action: "resolve", reason } })}>
      <p className={styles.muted} style={{ margin: 0 }}>
        {flag.account.name} · {flag.details || FLAG_TYPE_LABELS[flag.type]}
      </p>
      <ReasonField id="cf-resolve" value={reason} onChange={setReason} placeholder="How was it resolved? The Super Distributor sees this." />
    </AdminModal>
  );
}

function RaiseModal({ sds, onClose, onRun, submitting, error }) {
  const distributors = useAdminDistributorsQuery({ limit: 200 });
  const [f, setF] = useState({ accountId: "", type: "complaint", severity: "medium", title: "", details: "" });
  const [reason, setReason] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <AdminModal title="Raise a compliance flag" onClose={onClose} submitLabel="Raise flag" submitting={submitting} canSubmit={!!f.accountId && !!f.title.trim() && !!reason.trim()} error={error} onSubmit={() => onRun({ method: "POST", url: "/api/admin/compliance-flags", body: { ...f, reason } })}>
      <Field label="On" id="af-acc">
        <select id="af-acc" className={styles.select} value={f.accountId} onChange={set("accountId")}>
          <option value="">Choose</option>
          <optgroup label="Super Distributors">
            {sds.map((x) => (
              <option key={x._id} value={x._id}>
                {x.profile?.companyName || x.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Distributors">
            {(distributors.data?.distributors || []).map((d) => (
              <option key={d._id} value={d._id}>
                {d.profile?.companyName || d.name}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
      <div className={styles.grid2}>
        <Field label="Kind" id="af-type">
          <select id="af-type" className={styles.select} value={f.type} onChange={set("type")}>
            {Object.entries(FLAG_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Severity" id="af-sev">
          <select id="af-sev" className={styles.select} value={f.severity} onChange={set("severity")}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </Field>
      </div>
      <Field label="What is the issue" id="af-title">
        <input id="af-title" className={styles.input} maxLength={200} value={f.title} onChange={set("title")} />
      </Field>
      <Field label="Details (optional)" id="af-details">
        <textarea id="af-details" className={styles.input} rows={3} maxLength={3000} value={f.details} onChange={set("details")} />
      </Field>
      <ReasonField id="af-reason" value={reason} onChange={setReason} />
    </AdminModal>
  );
}
