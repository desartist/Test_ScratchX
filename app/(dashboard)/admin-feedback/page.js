"use client";

// ScratchX: the feedback and feature request inbox (P1 step 13). Filter, move each one through
// new → reviewing → planned → done | declined, and reply (the submitter sees the reply).
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { Tabs, formatDate } from "@/components/network/SdShared";
import { useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import { FEEDBACK_TYPE_LABELS, FEEDBACK_CATEGORY_LABELS, FEEDBACK_STATUS_LABELS, FEEDBACK_STATUS_COLORS } from "@/components/network/feedbackLabels";
import styles from "@/components/network/adminNetwork.module.css";

const ROLE = { Super_Distributor: "Super Distributor", Distributor: "Distributor" };

async function get(url) {
  const res = await fetch(url, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export default function AdminFeedbackPage() {
  const [status, setStatus] = useState("new");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [regionId, setRegionId] = useState("");
  const [editing, setEditing] = useState(null);
  const mutation = useAdminNetworkMutation();
  const qs = new URLSearchParams({ status, ...(type ? { type } : {}), ...(category ? { category } : {}), ...(regionId ? { regionId } : {}) });
  const { data, error } = useQuery({ queryKey: ["admin-network", "feedback", status, type, category, regionId], queryFn: () => get(`/api/admin/feedback?${qs}`) });

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Feedback</h1>
            <p>Feedback and feature requests from Super Distributors and distributors.</p>
          </div>
        </div>
        <Tabs
          label="Status"
          active={status}
          onChange={setStatus}
          tabs={[...Object.entries(FEEDBACK_STATUS_LABELS).map(([id, label]) => ({ id, label, count: data?.counts?.[id] })), { id: "all", label: "All" }]}
        />
        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Kind" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Feedback and requests</option>
              {Object.entries(FEEDBACK_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {Object.entries(FEEDBACK_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Region" value={regionId} onChange={(e) => setRegionId(e.target.value)}>
              <option value="">All regions</option>
              {(data?.regions || []).map((r) => (
                <option key={r._id} value={r._id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : !data ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.items.length ? (
            <div className={styles.empty}>Nothing here.</div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {data.items.map((i) => (
                <div key={i._id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong>{i.title}</strong>
                      <div className={styles.muted}>
                        {FEEDBACK_TYPE_LABELS[i.type]} · {FEEDBACK_CATEGORY_LABELS[i.category]} · {i.submitter} ({ROLE[i.submitterRole]}){i.regionName ? ` · ${i.regionName}` : ""} · {formatDate(i.createdAt)}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                      <span style={{ color: FEEDBACK_STATUS_COLORS[i.status], fontWeight: 700 }}>{FEEDBACK_STATUS_LABELS[i.status]}</span>
                      <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setEditing(i)}>
                        Update
                      </button>
                    </div>
                  </div>
                  <p style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>{i.body}</p>
                  {i.reply && <p className={styles.muted} style={{ margin: "8px 0 0" }}>Your reply: {i.reply}</p>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      {editing && (
        <UpdateModal
          item={editing}
          onClose={() => {
            setEditing(null);
            mutation.reset();
          }}
          submitting={mutation.isPending}
          error={mutation.error?.message}
          onSubmit={(body) => mutation.mutate({ method: "PATCH", url: `/api/admin/feedback/${editing._id}`, body }, { onSuccess: () => setEditing(null) })}
        />
      )}
    </div>
  );
}

function UpdateModal({ item, onClose, onSubmit, submitting, error }) {
  const [status, setStatus] = useState(item.status);
  const [reply, setReply] = useState(item.reply || "");
  return (
    <AdminModal title={item.title} onClose={onClose} submitLabel="Save" submitting={submitting} canSubmit={status !== item.status || reply.trim() !== (item.reply || "")} error={error} onSubmit={() => onSubmit({ status, reply })}>
      <Field label="Status" id="fbu-status">
        <select id="fbu-status" className={styles.select} value={status} onChange={(e) => setStatus(e.target.value)}>
          {Object.entries(FEEDBACK_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Reply (optional)" id="fbu-reply" hint="The submitter sees this and is notified.">
        <textarea id="fbu-reply" className={styles.input} rows={4} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} />
      </Field>
    </AdminModal>
  );
}
