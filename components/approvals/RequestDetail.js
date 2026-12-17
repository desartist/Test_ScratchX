"use client";

// One request: what it asks, what approving would change, documents, history, and the
// actions this viewer may take. The buttons mirror the server's transition table; the
// server is still the one that decides.
import React, { useState } from "react";
import { X, AlertTriangle, ExternalLink } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import { StatusBadge } from "@/components/network/AdminModal";
import { useApprovalQuery, useApprovalMutation } from "@/hooks/queries/useApprovalsQuery";
import { describeChange, statusText, STATUS_TONE, formatDateTime } from "./approvalUi";
import styles from "@/components/network/adminNetwork.module.css";

export function RequestStatus({ request }) {
  // Approved but not applied needs attention, so it is red, not green.
  const tone = request.status === "approved" && request.executionError ? "suspended" : STATUS_TONE[request.status] || "pending";
  return <StatusBadge status={tone} label={statusText(request)} />;
}

function actionsFor(account, r) {
  if (!account || !r) return [];
  const me = String(account._id || account.id);
  const isAdmin = account.role === "Super_Admin";
  const isRequester = String(r.requesterId) === me;
  const isReviewer = r.reviewerId && String(r.reviewerId) === me;
  const out = [];
  if (isRequester && ["draft", "changes_required"].includes(r.status)) out.push("submit");
  if (isReviewer && r.status === "submitted") out.push("forward_approve", "forward_reject", "return");
  if (isAdmin && ["submitted", "under_review"].includes(r.status)) out.push("approve", "request_changes", "reject");
  if (isAdmin && r.status === "approved" && r.executionError) out.push("retry");
  if (isRequester && ["draft", "submitted", "under_review", "changes_required"].includes(r.status)) out.push("cancel");
  return out;
}

const BUTTON = {
  submit: { label: "Send to ScratchX", tone: "primary", path: "submit" },
  forward_approve: { label: "Forward, recommend approve", tone: "primary", path: "review", body: { decision: "forward", recommendation: "approve" } },
  forward_reject: { label: "Forward, recommend reject", tone: "secondary", path: "review", body: { decision: "forward", recommendation: "reject" } },
  return: { label: "Send back for changes", tone: "secondary", path: "review", body: { decision: "return" }, needsNote: true },
  approve: { label: "Approve and apply", tone: "primary", path: "approve" },
  request_changes: { label: "Ask for changes", tone: "secondary", path: "request-changes", needsNote: true },
  reject: { label: "Reject", tone: "danger", path: "reject", needsNote: true },
  retry: { label: "Retry applying", tone: "primary", path: "retry" },
  cancel: { label: "Cancel request", tone: "danger", path: "cancel" },
};

export default function RequestDetail({ id, onClose }) {
  const { account } = useAuthContext();
  const { data: r, isPending, error } = useApprovalQuery(id);
  const mutation = useApprovalMutation();
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(null);
  // P1 step 11: ScratchX can mark a rejection as against policy (counts against Compliance).
  const [policy, setPolicy] = useState(false);
  const isAdmin = account?.role === "Super_Admin";
  const reviewDoc = (url, status) => {
    const note = status === "rejected" ? window.prompt("Why is this document rejected? The requester sees this.") : null;
    if (status === "rejected" && !note?.trim()) return;
    mutation.mutate({ url: `/api/approvals/${id}/documents`, body: { url, status, note } });
  };

  const act = (key) => {
    const spec = BUTTON[key];
    if (spec.needsNote && !note.trim()) {
      setPending(key);
      return;
    }
    mutation.mutate(
      { url: `/api/approvals/${id}/${spec.path}`, body: { ...(spec.body || {}), note: note.trim() || undefined, ...(key === "reject" && policy ? { policy: true } : {}) } },
      {
        onSuccess: () => {
          setNote("");
          setPending(null);
        },
      }
    );
  };

  const actions = actionsFor(account, r);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} style={{ maxWidth: 680 }} role="dialog" aria-modal="true" aria-label="Request" onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHead}>
          <h2>{r ? `${r.typeLabel} · ${r.requestNumber}` : "Request"}</h2>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {error && <div className={styles.error}>{error.message}</div>}
        {isPending && <div className={styles.empty}>Loading…</div>}

        {r && (
          <div className={styles.form}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <RequestStatus request={r} />
              <span className={styles.muted}>
                {r.subjectLabel ? `${r.subjectLabel} · ` : ""}raised by {r.requesterName} ({r.requesterRole.replace("_", " ")}) on {formatDateTime(r.createdAt)}
              </span>
            </div>

            {r.executionError && (
              <div className={styles.error} role="alert" style={{ display: "flex", gap: 8 }}>
                <AlertTriangle size={18} style={{ flexShrink: 0 }} />
                <span>
                  Approved, but the change could not be applied, and nothing was changed: {r.executionError}
                </span>
              </div>
            )}

            <section>
              <span className={styles.label}>What approving does</span>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <tbody>
                    {describeChange(r).map((row) => (
                      <tr key={row.label}>
                        <td className={styles.muted} style={{ width: "34%" }}>
                          {row.label}
                        </td>
                        <td>
                          {row.before !== undefined && (
                            <>
                              <span style={{ textDecoration: "line-through", color: "#94a3b8" }}>{row.before || "—"}</span> →{" "}
                            </>
                          )}
                          <strong>{row.after || "—"}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {r.reason && (
              <section>
                <span className={styles.label}>Why</span>
                <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{r.reason}</p>
              </section>
            )}

            {r.reviewerRecommendation && (
              <div className={styles.banner}>
                Super Distributor recommends {r.reviewerRecommendation === "approve" ? "approving" : "rejecting"}
                {r.reviewerNote ? `: ${r.reviewerNote}` : "."}
              </div>
            )}
            {r.decisionNote && (
              <section>
                <span className={styles.label}>ScratchX note{r.status === "rejected" && r.rejectedForPolicy ? " · rejected as against policy" : ""}</span>
                <p style={{ margin: "6px 0 0" }}>{r.decisionNote}</p>
              </section>
            )}

            {r.documents?.length > 0 && (
              <section>
                <span className={styles.label}>Documents</span>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {r.documents.map((d) => (
                    <li key={d.url}>
                      <a href={d.url} target="_blank" rel="noopener noreferrer">
                        {d.name || d.url} <ExternalLink size={12} />
                      </a>{" "}
                      <span className={styles.muted} style={{ color: d.status === "verified" ? "#15803d" : d.status === "rejected" ? "#b91c1c" : undefined, fontWeight: 600 }}>
                        · {d.status === "verified" ? "verified" : d.status === "rejected" ? `rejected${d.reviewNote ? `: ${d.reviewNote}` : ""}` : "not checked yet"}
                      </span>
                      {isAdmin && d.status === "pending" && (
                        <>
                          {" "}
                          <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} disabled={mutation.isPending} onClick={() => reviewDoc(d.url, "verified")}>
                            Verify
                          </button>{" "}
                          <button type="button" className={styles.linkButton} style={{ color: "#b91c1c" }} disabled={mutation.isPending} onClick={() => reviewDoc(d.url, "rejected")}>
                            Reject
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <span className={styles.label}>History</span>
              <ol style={{ margin: "6px 0 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                {r.history.map((h, i) => (
                  <li key={i} className={styles.muted}>
                    <strong style={{ color: "#0f172a" }}>{h.action.replace("_", " ")}</strong> by {h.byName} · {formatDateTime(h.at)}
                    {h.note ? <div style={{ color: "#334155" }}>{h.note}</div> : null}
                  </li>
                ))}
              </ol>
            </section>

            {actions.length > 0 && (
              <>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="request-note">
                    Note {pending ? <span className={styles.muted}>(needed to {BUTTON[pending].label.toLowerCase()})</span> : <span className={styles.muted}>(optional)</span>}
                  </label>
                  <textarea id="request-note" className={styles.input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                {actions.includes("reject") && (
                  <label className={styles.check}>
                    <input type="checkbox" checked={policy} onChange={(e) => setPolicy(e.target.checked)} /> If rejecting: it is against policy (counts against the network&apos;s Compliance score)
                  </label>
                )}
                {mutation.error && <div className={styles.error}>{mutation.error.message}</div>}
                <div className={styles.headerActions}>
                  {actions.map((key) => {
                    const spec = BUTTON[key];
                    const cls = spec.tone === "primary" ? styles.primaryButton : spec.tone === "danger" ? styles.dangerButton : styles.secondaryButton;
                    return (
                      <button key={key} type="button" className={cls} disabled={mutation.isPending} onClick={() => act(key)}>
                        {mutation.isPending && mutation.variables?.url?.endsWith(spec.path) ? "Please wait…" : spec.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
