"use client";

// Super Distributors and Distributors: send ScratchX feedback or a feature request, and follow
// what happens to it (P1 step 13).
import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { formatDate } from "@/components/network/SdShared";
import { FEEDBACK_TYPE_LABELS, FEEDBACK_CATEGORY_LABELS, FEEDBACK_STATUS_LABELS, FEEDBACK_STATUS_COLORS } from "@/components/network/feedbackLabels";
import styles from "@/components/network/adminNetwork.module.css";

async function call(body) {
  const res = await fetch("/api/feedback", { method: body ? "POST" : "GET", credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

export default function FeedbackPage() {
  const client = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["my-feedback"], queryFn: () => call() });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ type: "feature_request", category: "campaigns", title: "", body: "" });
  const send = useMutation({
    mutationFn: (body) => call(body),
    onSuccess: () => {
      setOpen(false);
      setF({ type: "feature_request", category: "campaigns", title: "", body: "" });
      client.invalidateQueries({ queryKey: ["my-feedback"] });
    },
  });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Feedback</h1>
            <p>Tell ScratchX what works, what doesn&apos;t, and what you&apos;d like next. You&apos;ll see what happens to each one here.</p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.primaryButton} onClick={() => setOpen(true)}>
              <Plus size={16} /> Send feedback
            </button>
          </div>
        </div>
        {error && <div className={styles.error}>{error.message}</div>}
        <section className={styles.card}>
          {!data ? (
            !error && <div className={styles.empty}>Loading…</div>
          ) : !data.items.length ? (
            <div className={styles.empty}>Nothing sent yet.</div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {data.items.map((i) => (
                <div key={i._id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <strong>{i.title}</strong>
                    <span style={{ color: FEEDBACK_STATUS_COLORS[i.status], fontWeight: 700 }}>{FEEDBACK_STATUS_LABELS[i.status]}</span>
                  </div>
                  <div className={styles.muted}>
                    {FEEDBACK_TYPE_LABELS[i.type]} · {FEEDBACK_CATEGORY_LABELS[i.category]} · {formatDate(i.createdAt)}
                  </div>
                  <p style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>{i.body}</p>
                  {i.reply && (
                    <p style={{ margin: "8px 0 0", padding: 10, background: "#f8fafc", borderRadius: 8 }}>
                      <strong>ScratchX:</strong> {i.reply}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      {open && (
        <AdminModal title="Send feedback" onClose={() => setOpen(false)} submitLabel="Send to ScratchX" submitting={send.isPending} canSubmit={!!f.title.trim() && !!f.body.trim()} error={send.error?.message} onSubmit={() => send.mutate(f)}>
          <div className={styles.grid2}>
            <Field label="Kind" id="fb-type">
              <select id="fb-type" className={styles.select} value={f.type} onChange={set("type")}>
                {Object.entries(FEEDBACK_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="About" id="fb-cat">
              <select id="fb-cat" className={styles.select} value={f.category} onChange={set("category")}>
                {Object.entries(FEEDBACK_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Title" id="fb-title">
            <input id="fb-title" className={styles.input} maxLength={200} value={f.title} onChange={set("title")} />
          </Field>
          <Field label={f.type === "feature_request" ? "What would help, and why" : "What happened"} id="fb-body">
            <textarea id="fb-body" className={styles.input} rows={6} maxLength={5000} value={f.body} onChange={set("body")} />
          </Field>
        </AdminModal>
      )}
    </div>
  );
}
