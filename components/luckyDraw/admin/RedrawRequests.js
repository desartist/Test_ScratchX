"use client";

import Link from "next/link";
import React, { useState } from "react";
import { AlertCircle } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { WORKFLOW_LABEL, prizeLevelLabel } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

const STATUS_PILL = { pending: "pill_pending", approved: "pill_prize_delivered", declined: "pill_cancelled" };

/** Approve (draw a replacement now) or decline (reason required) one request. Super Admin only. */
function DecideSheet({ request, decision, onClose, onDone }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const approve = decision === "approve";

  async function save() {
    if (!approve && !note.trim()) {
      setError("Say why the request is declined; the store sees it.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/admin/lucky-draws/redraw-requests/${request._id}`, { method: "POST", body: { decision, note: note.trim() } });
      onDone(approve ? "Replacement drawn and texted." : "Request declined.");
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title={approve ? "Approve and draw a replacement?" : "Decline this request?"}
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={approve ? styles.primaryButton : styles.dangerButton} onClick={save} disabled={saving}>
            {saving ? "Saving…" : approve ? "Approve and draw" : "Decline"}
          </button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          {approve
            ? "A new winner for the same prize is picked at random (secure generator) from customers in this draw who have not won. The replaced winner’s record is kept. This can’t be undone."
            : "The winner stays as they are and the store is told the request was declined."}
        </p>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-decide-note">
            {approve ? "Note" : "Reason"} {approve ? <span className={styles.labelHint}>(optional)</span> : <span className={styles.required} aria-hidden="true">*</span>}
          </label>
          <input id="ld-decide-note" className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </div>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}

/** Winner replacement requests with Approve / Decline on pending ones. */
export default function RedrawRequests({ requests, canDecide, showCampaign = false, onChanged }) {
  const [deciding, setDeciding] = useState(null);
  const [notice, setNotice] = useState("");

  if (!requests.length) return <p className={styles.muted}>No replacement requests.</p>;

  return (
    <>
      {notice && <p className={styles.okBox} role="status">{notice}</p>}
      <ul className={styles.rowList}>
        {requests.map((r) => (
          <li key={r._id} className={`${styles.row} ${styles.rowNoIcon}`}>
            <span className={styles.rowMain}>
              <strong>
                {r.winner ? `${r.winner.name} · ${prizeLevelLabel(r.winner.rank)}: ${r.winner.prizeDescription}` : "Winner"}
              </strong>
              {showCampaign && (
                <span>
                  <Link className={styles.textLink} href={`/admin-lucky-draws/${r.campaignId}`}>{r.campaignName || "Open the draw"}</Link>
                </span>
              )}
              <span>
                {r.winner ? `${r.winner.entryCode || ""} · phone ending ${r.winner.phoneEnding} · ${WORKFLOW_LABEL[r.winner.workflowStatus] || r.winner.workflowStatus}` : ""}
              </span>
              <span>Store says: “{r.reason}”</span>
              {r.decisionNote && <span>Decision: “{r.decisionNote}”</span>}
            </span>
            <span className={styles.rowSide}>
              <span className={`${styles.pill} ${styles[STATUS_PILL[r.status]]}`}>{r.status}</span>
              <span>{formatDateTime(r.createdAt)}</span>
            </span>
            {r.status === "pending" && canDecide && (
              <span className={styles.rowFoot}>
                <span />
                <span className={styles.actions}>
                  <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setDeciding({ request: r, decision: "decline" })}>Decline</button>
                  <button type="button" className={`${styles.primaryButton} ${styles.smallButton}`} onClick={() => setDeciding({ request: r, decision: "approve" })}>Approve</button>
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {deciding && (
        <DecideSheet
          request={deciding.request}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onDone={(message) => {
            setDeciding(null);
            setNotice(message);
            onChanged();
          }}
        />
      )}
    </>
  );
}
