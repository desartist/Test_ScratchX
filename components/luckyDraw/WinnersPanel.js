"use client";

import React, { useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import { levelIcon } from "@/components/luckyDraw/icons";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { WINNER_WORKFLOW_STATUSES } from "@/lib/luckyDraw/constants";
import { WORKFLOW_LABEL, formatDay, maskEmail, maskPhone, prizeLevelLabel } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

const PREVIEW = 10;
const FILTERS = [
  ["all", "All"],
  ["todo", "To follow up"],
  ["prize_delivered", "Delivered"],
  ["problem", "Rejected / unreachable"],
];
const TODO = ["selected", "contact_pending", "contacted", "verification_pending", "confirmed"];
const PROBLEM = ["rejected", "unreachable"];
// Replaced winners count under "Rejected / unreachable" only.
const matches = (w, filter) =>
  filter === "all" ||
  (filter === "problem" ? PROBLEM.includes(w.workflowStatus) : !w.supersededAt && (filter === "todo" ? TODO.includes(w.workflowStatus) : w.workflowStatus === filter));

/** The owner asks ScratchX to draw a replacement for a rejected or unreachable winner. */
function ReplacementSheet({ winner, onClose, onSaved }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function send() {
    if (!reason.trim()) {
      setError("Say why this winner should be replaced.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/lucky-draws/winners/${winner._id}/replacement`, { method: "POST", body: { reason: reason.trim() } });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title="Ask for a replacement winner"
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={styles.primaryButton} onClick={send} disabled={saving}>{saving ? "Sending…" : "Send request"}</button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          ScratchX reviews the request. If approved, a new winner for <strong>{winner.prizeDescription}</strong> is drawn at random from the customers who have not won, and gets an SMS. {winner.customerName}&rsquo;s record is kept, marked as replaced.
        </p>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-replace-reason">Reason<span className={styles.required} aria-hidden="true">*</span></label>
          <input id="ld-replace-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Could not reach them for 7 days" />
        </div>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}
// Statuses the owner can choose; "selected" is only ever set by the draw.
const CHOICES = WINNER_WORKFLOW_STATUSES.filter((s) => s !== "selected");

/** The owner records where they are with one winner, with an optional note (required to reject). */
function WorkflowSheet({ winner, onClose, onSaved }) {
  const [status, setStatus] = useState(CHOICES.find((s) => s !== winner.workflowStatus) || "contacted");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (status === "rejected" && !note.trim()) {
      setError("Say why this winner is rejected.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/lucky-draws/winners/${winner._id}/workflow`, { method: "PATCH", body: { status, note: note.trim() } });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title="Update winner"
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={status === "rejected" ? styles.dangerButton : styles.primaryButton} onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          <strong>{winner.customerName}</strong> · {prizeLevelLabel(winner.rank)}: {winner.prizeDescription}. Now: {WORKFLOW_LABEL[winner.workflowStatus]}.
        </p>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-workflow-status">New status</label>
          <SelectMenu
            id="ld-workflow-status"
            value={status}
            options={CHOICES.filter((s) => s !== winner.workflowStatus).map((s) => ({ value: s, label: WORKFLOW_LABEL[s] }))}
            onChange={setStatus}
          />
        </div>
        {status === "prize_delivered" && <p className={styles.hint} style={{ margin: 0 }}>This also uses up the winner&rsquo;s claim code.</p>}
        {status === "rejected" && <p className={styles.hint} style={{ margin: 0 }}>The winner&rsquo;s claim code stops working. Replacing them needs an admin-approved redraw.</p>}
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-workflow-note">
            Note {status === "rejected" ? <span className={styles.required} aria-hidden="true">*</span> : <span className={styles.labelHint}>(optional)</span>}
          </label>
          <input id="ld-workflow-note" className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Called twice, no answer" />
        </div>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}

/**
 * The Winners tab: each winner with their prize (and picture), entry ID, store, draw date and where
 * the follow-up is, with its history. Contact details are masked.
 */
export default function WinnersPanel({ winners, prizes, drawDate, redrawRequests = [], onChanged }) {
  const [filter, setFilter] = useState("all");
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(null);
  const [updating, setUpdating] = useState(null);
  const [replacing, setReplacing] = useState(null);
  // The latest replacement request for each winner.
  const requestByWinner = new Map();
  for (const r of redrawRequests) if (!requestByWinner.has(String(r.winnerId))) requestByWinner.set(String(r.winnerId), r);

  if (winners.length === 0) {
    return <p className={styles.muted}>No winners yet. They appear here once the draw has run.</p>;
  }

  const imageByRank = new Map(prizes.map((p) => [p.rank, p.imageUrl]));
  const counts = Object.fromEntries(FILTERS.map(([key]) => [key, winners.filter((w) => matches(w, key)).length]));
  const filtered = winners.filter((w) => matches(w, filter));
  const shown = showAll ? filtered : filtered.slice(0, PREVIEW);

  return (
    <section aria-labelledby="ld-winners-title">
      <div className={styles.listHead}>
        <h2 className={styles.listTitle} id="ld-winners-title">Winners<span className={styles.listCount}> · {formatNumber(winners.filter((w) => !w.supersededAt).length)}</span></h2>
        {drawDate && <span className={styles.listCount}>Drawn {formatDateTime(drawDate)}</span>}
      </div>
      <div className={`${styles.seg} ${styles.segFull}`} role="tablist" aria-label="Filter winners" style={{ marginBottom: 12 }}>
        {FILTERS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={filter === key} className={`${styles.segButton} ${filter === key ? styles.segOn : ""}`} onClick={() => { setFilter(key); setShowAll(false); }}>
            {label} <span className={styles.segCount}>{counts[key]}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className={styles.muted}>No winners here.</p>
      ) : (
        <ul className={styles.rowList}>
          {shown.map((w) => {
            const Icon = levelIcon(w.rank);
            const image = imageByRank.get(w.rank);
            const expanded = open === w._id;
            const closed = !!w.supersededAt || w.workflowStatus === "prize_delivered" || (w.status === "expired" && w.workflowStatus !== "prize_delivered");
            const request = requestByWinner.get(String(w._id));
            const canAskReplacement = !w.supersededAt && PROBLEM.includes(w.workflowStatus) && (!request || request.status === "declined");
            return (
              <li key={w._id} className={styles.row}>
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={styles.rowIcon} src={image} alt="" />
                ) : (
                  <span className={styles.rowIcon}><Icon size={20} aria-hidden="true" /></span>
                )}
                <span className={styles.rowMain}>
                  <strong>{w.customerName}</strong>
                  <span>{prizeLevelLabel(w.rank)} · {w.prizeDescription}</span>
                  <span>
                    <span className={styles.mono}>{w.entryCode || "—"}</span>
                    {w.storeName ? ` · ${w.storeName}` : ""} · {[maskPhone(w.customerPhone), maskEmail(w.customerEmail)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={styles.rowSide}>
                  {w.supersededAt ? (
                    <span className={`${styles.pill} ${styles.pill_non_winner}`}>Replaced</span>
                  ) : (
                    <span className={`${styles.pill} ${styles[`pill_${w.workflowStatus}`]}`}>{WORKFLOW_LABEL[w.workflowStatus] || w.workflowStatus}</span>
                  )}
                  {w.replacesWinnerId && <span>Replacement winner</span>}
                  {w.status === "expired" && !w.supersededAt && <span>Claim expired</span>}
                  {request?.status === "pending" && <span>Replacement requested</span>}
                  {request?.status === "declined" && !w.supersededAt && <span title={request.decisionNote || ""}>Replacement declined</span>}
                </span>
                <span className={styles.rowFoot}>
                  <span className={styles.rowMain}>
                    <span>
                      Claim code <span className={styles.mono}>{w.claimCode}</span>
                      {w.redeemedAt ? ` · collected ${formatDay(w.redeemedAt)}` : ` · valid until ${formatDay(w.expiresAt)}`}
                    </span>
                  </span>
                  <span className={styles.actions}>
                    {(w.workflowHistory || []).length > 0 && (
                      <button type="button" className={styles.textLink} onClick={() => setOpen(expanded ? null : w._id)} aria-expanded={expanded}>
                        History{expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                      </button>
                    )}
                    {canAskReplacement && (
                      <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setReplacing(w)}>Ask for replacement</button>
                    )}
                    {!closed && (
                      <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setUpdating(w)}>Update</button>
                    )}
                  </span>
                </span>
                {expanded && (
                  <ol className={styles.historyList}>
                    {[...w.workflowHistory].reverse().map((h, i) => (
                      <li key={`${h.at}-${i}`}>
                        <strong>{WORKFLOW_LABEL[h.status] || h.status}</strong> · {formatDateTime(h.at)}
                        {h.note ? <span className={styles.cellSub}>{h.note}</span> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {filtered.length > PREVIEW && (
        <button type="button" className={`${styles.secondaryButton} ${styles.listMore}`} onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
          {showAll ? "Show fewer" : `Show all ${formatNumber(filtered.length)}`}
        </button>
      )}
      {replacing && (
        <ReplacementSheet
          winner={replacing}
          onClose={() => setReplacing(null)}
          onSaved={() => {
            setReplacing(null);
            onChanged();
          }}
        />
      )}
      {updating && (
        <WorkflowSheet
          winner={updating}
          onClose={() => setUpdating(null)}
          onSaved={() => {
            setUpdating(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}
