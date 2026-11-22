"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, AlertTriangle, CalendarClock, CalendarPlus, CheckCircle2, Eye, KeyRound, MonitorSmartphone, Pause, Pencil, Play, Plus, QrCode, Radio, Send, Store, Ticket, Trash2, Trophy, XCircle } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ActionRow from "@/components/luckyDraw/ActionRow";
import AddEntryModal from "@/components/luckyDraw/AddEntryModal";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import PageHead from "@/components/luckyDraw/PageHead";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import Sheet from "@/components/luckyDraw/Sheet";
import StepBar from "@/components/luckyDraw/StepBar";
import EntriesTable from "@/components/luckyDraw/EntriesTable";
import ReportPanel from "@/components/luckyDraw/ReportPanel";
import WinnersPanel from "@/components/luckyDraw/WinnersPanel";
import { drawIcon, levelIcon } from "@/components/luckyDraw/icons";
import { api, formatDateTime, istInputToIso, pluralEntries, toISTInputValue } from "@/lib/luckyDraw/clientApi";
import { LUCKY_DRAW_COUNTER_ENTRIES_ENABLED } from "@/lib/featureFlags";
import { QR_ENTRY_DRAW_TYPES, STAFF_ENTRY_DRAW_TYPES } from "@/lib/luckyDraw/constants";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { prizeTotals } from "@/lib/luckyDraw/prizeCategories";
import { DRAW_TYPE_LABEL, prizeLevelLabel, daysUntil, drawStage, formatDay, formatDayTime, pluralDays } from "@/lib/luckyDraw/display";
import styles from "../luckyDraws.module.css";

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_LABEL = { entries_close: "Entries close moved", reveal: "Draw date moved", draw: "Draw date changed" };
const winnerStatus = (w) => (w.status === "redeemed" ? "claimed" : w.status === "expired" ? "expired" : "pending");
const TABS = [
  ["overview", "Overview"],
  ["prizes", "Prizes"],
  ["stores", "Stores & QR"],
  ["entries", "Customer entries"],
  ["winners", "Winners"],
  ["reports", "Reports"],
];

function ExtendSheet({ isOpen, campaign, openDraw, onClose, onSaved }) {
  const closeDate = new Date(campaign.endDate);
  const revealDate = new Date(openDraw?.drawDate || campaign.revealDate || campaign.endDate);
  const entriesClosed = closeDate <= new Date();
  const [target, setTarget] = useState(entriesClosed ? "reveal" : "entries_close");
  const [days, setDays] = useState(entriesClosed ? 3 : 7);
  const [custom, setCustom] = useState("");
  const [notify, setNotify] = useState(true);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const current = target === "entries_close" ? closeDate : revealDate;
  // A date that has already passed is moved from now, so "+1 day" never lands in the past.
  const base = new Date(Math.max(current.getTime(), Date.now()));
  const newDate = days ? new Date(base.getTime() + days * DAY_MS) : custom ? new Date(istInputToIso(custom) || NaN) : null;
  const validNew = newDate && !Number.isNaN(newDate.getTime()) && newDate > current && newDate > new Date();
  const gap = Math.max(0, revealDate - closeDate);
  const revealMoves = target === "entries_close" && validNew && newDate > revealDate;
  const movedReveal = revealMoves ? new Date(newDate.getTime() + gap) : null;
  const customers = openDraw?.customerCount ?? 0;

  const pick = (nextTarget, nextDays) => {
    setTarget(nextTarget);
    setDays(nextDays);
    setCustom("");
    setError("");
  };

  async function save() {
    if (!validNew) {
      setError("Pick a date later than the current one.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await api(`/api/lucky-draws/campaigns/${campaign._id}/dates`, {
        method: "PATCH",
        body: { target, newDate: newDate.toISOString(), reason, notifyEntrants: notify },
      });
      onSaved(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen={isOpen}
      title="Extend dates"
      onClose={onClose}
      focusField={false}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={styles.primaryButton} disabled={saving || !validNew} onClick={save}>{saving ? "Saving…" : "Save new dates"}</button>
        </div>
      }
    >
      <div className={styles.form}>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        <div className={styles.field}>
          <span className={styles.label} id="extend-target">What to extend</span>
          <div className={`${styles.seg} ${styles.segFull}`} role="radiogroup" aria-labelledby="extend-target">
            <button type="button" role="radio" aria-checked={target === "entries_close"} disabled={entriesClosed} className={`${styles.segButton} ${target === "entries_close" ? styles.segOn : ""}`} onClick={() => pick("entries_close", 7)}>Entries close</button>
            <button type="button" role="radio" aria-checked={target === "reveal"} className={`${styles.segButton} ${target === "reveal" ? styles.segOn : ""}`} onClick={() => pick("reveal", 3)}>Draw date</button>
          </div>
          {entriesClosed && <p className={styles.hint}>Entries have closed; only the draw date can move.</p>}
        </div>

        <dl className={styles.factGrid}>
          <div><dt>Now</dt><dd>{formatDayTime(current)}</dd></div>
          <div><dt>New</dt><dd>{validNew ? formatDayTime(newDate) : "—"}</dd></div>
        </dl>

        <div className={styles.field}>
          <span className={styles.label} id="extend-by">Extend by</span>
          <div className={styles.chips} role="group" aria-labelledby="extend-by">
            {[1, 3, 7].map((n) => (
              <button key={n} type="button" aria-pressed={days === n} className={`${styles.chipButton} ${days === n ? styles.chipOn : ""}`} onClick={() => { setDays(n); setCustom(""); }}>{pluralDays(n)}</button>
            ))}
            <button type="button" aria-pressed={!days} className={`${styles.chipButton} ${!days ? styles.chipOn : ""}`} onClick={() => { setDays(0); setCustom(toISTInputValue(new Date(base.getTime() + DAY_MS))); }}>Pick a date</button>
          </div>
          {!days && (
            <input type="datetime-local" aria-label="New date and time (IST)" className={styles.input} value={custom} onChange={(e) => setCustom(e.target.value)} />
          )}
        </div>

        {revealMoves && (
          <div className={styles.warn}><AlertTriangle size={18} aria-hidden="true" /><span>The draw date moves too, to <strong>{formatDayTime(movedReveal)}</strong>.</span></div>
        )}

        <div className={styles.field}>
          <label className={styles.label} htmlFor="extend-reason">Reason <span className={styles.labelHint}>(optional)</span></label>
          <input id="extend-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Festival week sales are strong" />
        </div>
        <label className={styles.plainCheck}>
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span>Tell the {formatNumber(customers)} customer{customers === 1 ? "" : "s"} who entered</span>
        </label>
      </div>
    </Sheet>
  );
}

/** Cancels a Lucky Draw before its draw runs, with an optional reason. */
function CancelSheet({ campaign, onClose, onCancelled }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function cancel() {
    setSaving(true);
    setError("");
    try {
      await api(`/api/lucky-draws/campaigns/${campaign._id}/cancel`, { method: "POST", body: { reason: reason.trim() } });
      onCancelled();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title="Cancel this lucky draw?"
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Keep it</button>
          <button type="button" className={styles.dangerButton} onClick={cancel} disabled={saving}>{saving ? "Cancelling…" : "Cancel lucky draw"}</button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          Entries stop at once and the draw never runs. Entries already made are kept but not drawn. This can&rsquo;t be undone.
        </p>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-cancel-reason">Reason <span className={styles.labelHint}>(optional)</span></label>
          <input id="ld-cancel-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Prizes are no longer available" />
        </div>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}

/** The stage's main action: a link or a button, in the head on wider screens and the pinned bar on phones. */
function primaryButton({ href, icon: Icon, label, onClick, disabled }) {
  if (href) return <Link href={href} className={styles.primaryButton}><Icon size={16} aria-hidden="true" />{label}</Link>;
  return <button type="button" className={styles.primaryButton} onClick={onClick} disabled={disabled}><Icon size={16} aria-hidden="true" />{label}</button>;
}

/** The draw's progress on the wizard's step bar: Entries, Draw (or Reveal), Prizes. */
function progressOf({ campaign, stage, reveal, winners, totals, drawn }) {
  const claimed = winners.filter((w) => w.status === "redeemed").length;
  const steps = [
    { name: "Entries", sub: `${formatDay(campaign.startDate)} – ${formatDay(campaign.endDate)}` },
    { name: campaign.drawType === "live_online" ? "Reveal" : "Draw", sub: formatDay(reveal) },
    { name: "Prizes", sub: drawn ? `${formatNumber(claimed)} of ${formatNumber(winners.length)} claimed` : `${formatNumber(totals.totalWinners)} to win` },
  ];
  if (stage.key === "draft" || stage.key === "scheduled") return { steps, done: 0, current: -1 };
  if (stage.key === "completed") {
    const open = winners.some((w) => winnerStatus(w) === "pending");
    return open ? { steps, done: 2, current: 2 } : { steps, done: 3, current: -1 };
  }
  if (stage.key === "open" || (stage.key === "paused" && new Date(campaign.endDate) > new Date())) return { steps, done: 0, current: 0 };
  return { steps, done: 1, current: 1 };
}

function LuckyDrawDetail() {
  const { id } = useParams();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [qr, setQr] = useState(null);
  // The store whose QR code the sheet shows: each store gets its own (?store=), as in the scratch campaign QR studio.
  const [qrStoreId, setQrStoreId] = useState("");
  const [showExtend, setShowExtend] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const [runError, setRunError] = useState("");
  const [showAddEntry, setShowAddEntry] = useState(false);
  const [entriesKey, setEntriesKey] = useState(0);
  const [showCancel, setShowCancel] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [tab, setTab] = useState("overview");
  const [arrival, setArrival] = useState(null);
  const [now, setNow] = useState(null);

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/lucky-draws/campaigns/${id}`);
      setDetail(data);
      setNow(new Date());
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
    const params = new URLSearchParams(window.location.search);
    if (TABS.some(([key]) => key === params.get("tab"))) setTab(params.get("tab"));
    if (params.get("published")) setArrival({ kind: "published" });
    else if (params.get("saved")) setArrival({ kind: "saved" });
    else if (params.get("picked")) setArrival({ kind: "picked" });
    else if (params.get("notPublished")) setArrival({ kind: "draft", message: params.get("notPublished") });
  }, [load]);

  const showError = (message) => {
    setError(message);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  async function perform(label, action, done = "") {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
      await load();
      if (done) setNotice(done);
    } catch (err) {
      showError(err.message);
    } finally {
      setBusy("");
    }
  }

  const winners = useMemo(() => detail?.winners || [], [detail]);

  // On phones the tab row scrolls sideways: keep the selected tab in view (also when opened with ?tab=).
  const hasDetail = !!detail;
  useEffect(() => {
    if (!hasDetail) return;
    const button = document.getElementById(`ld-tab-${tab}`);
    const row = button?.parentElement;
    if (!button || !row) return;
    const left = button.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + button.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo?.({ left: Math.max(0, left - 16), behavior: "smooth" });
    }
  }, [tab, hasDetail]);

  if (!detail) {
    return (
      <div className={`${styles.container} ${styles.containerCentered}`}>
        <div className={styles.column}>
          <PageHead title="Lucky draw" back={{ href: "/lucky-draws", label: "All lucky draws" }} />
          {error ? <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p> : <p className={styles.loading}>Loading…</p>}
        </div>
      </div>
    );
  }

  const { campaign, openDraw, pastDraws } = detail;
  const drawType = campaign.drawType;
  const DrawIcon = drawIcon(drawType);
  const latestDraw = pastDraws[0];
  const latestReveal = latestDraw?.reveal;
  const revealInProgress = !!latestReveal?.startedAt && !latestReveal?.completedAt;
  const today = now || new Date();
  const stage = drawStage({ ...campaign, revealInProgress }, { now: today, openDraw });
  const reveal = new Date(openDraw?.drawDate || campaign.revealDate || latestDraw?.executedAt || campaign.endDate);
  const totals = prizeTotals(campaign.prizeTiers);
  const prizes = [...campaign.prizeTiers].sort((a, b) => a.rank - b.rank);
  const isDraft = campaign.status === "draft";
  const cancelled = campaign.status === "cancelled";
  const suspended = campaign.status === "suspended";
  const ended = campaign.status === "ended" || cancelled || suspended;
  const drawRun = !!latestDraw || !!openDraw?.reveal?.startedAt;
  const canEdit = !ended && !drawRun;
  const canExtend = !ended && !openDraw?.reveal?.startedAt && (openDraw || isDraft);
  const entriesClosed = new Date(campaign.endDate) <= today;
  const entriesStarted = new Date(campaign.startDate) <= today;
  const entriesOpen = campaign.status === "active" && entriesStarted && !entriesClosed;
  // Counter entries are off: customers enter themselves by scanning the store QR.
  const canAddEntries = LUCKY_DRAW_COUNTER_ENTRIES_ENABLED === true && STAFF_ENTRY_DRAW_TYPES.includes(drawType) && entriesOpen;
  const takesQr = QR_ENTRY_DRAW_TYPES.includes(drawType);
  const qrDeskPath = `/lucky-draws/qr?campaign=${id}`;
  const history = [...(openDraw?.dateHistory || [])].reverse();
  const daysLeft = daysUntil(entriesClosed ? reveal : campaign.endDate, today);
  const countdown = stage.key === "live" ? "Live now" : stage.key === "due" ? "Now" : reveal <= today && entriesClosed ? "Due" : daysLeft === 0 ? "Today" : pluralDays(daysLeft);
  const unclaimed = winners.filter((w) => winnerStatus(w) === "pending").length;
  const entryDraw = {
    _id: campaign._id,
    name: campaign.name,
    minBillAmount: campaign.minBillAmount,
    stores: campaign.assignedStores.filter((s) => s.status === "active").map((s) => ({ storeId: s.storeId, storeName: s.storeName })),
  };
  const ranLabel = latestDraw?.triggeredBy?.source === "picked" ? "Winners picked in the shop" : drawType === "live_online" ? "Winners picked for the live reveal" : "Draw ran";
  const progress = progressOf({ campaign, stage, reveal, winners, totals, drawn: !!latestDraw });
  const livePath = `/lucky-draws/${id}/live`;

  const setStatus = (status) =>
    perform("status", () => api(`/api/lucky-draws/campaigns/${id}/status`, { method: "PATCH", body: { status } }), status === "paused" ? "Entries paused." : status === "active" && !isDraft ? "Entries open again." : "");
  const qrStores = entryDraw.stores;
  const qrStore = qrStores.find((s) => String(s.storeId) === String(qrStoreId)) || qrStores[0] || null;
  async function openQr(storeId = qrStore?.storeId) {
    setBusy("qr");
    setError("");
    try {
      const query = storeId ? `?store=${encodeURIComponent(String(storeId))}` : "";
      setQr(await api(`/api/lucky-draws/campaigns/${id}/qr${query}`));
      setQrStoreId(storeId ? String(storeId) : "");
    } catch (err) {
      showError(err.message);
    } finally {
      setBusy("");
    }
  }
  const qrFileName = `lucky-draw-${id}${qrStore ? `-${qrStore.storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : ""}.png`;
  const openRun = () => {
    setRunError("");
    setShowRun(true);
  };

  async function runNow() {
    setBusy("run");
    setRunError("");
    try {
      const result = await api(`/api/lucky-draws/draws/${openDraw._id}/run`, { method: "POST" });
      setShowRun(false);
      const unawarded = totals.totalWinners - result.winners.length;
      setNotice(
        `Done: ${result.winners.length} winner${result.winners.length === 1 ? "" : "s"} picked, ${result.notified.sent} texted.` +
          (unawarded > 0 ? ` ${unawarded} prize${unawarded === 1 ? "" : "s"} not given out (too few entries).` : ""),
      );
      await load();
    } catch (err) {
      setRunError(err.message);
    } finally {
      setBusy("");
    }
  }

  // The one thing to do now, pinned at the bottom like the wizard's Continue.
  let primary = null;
  if (cancelled || suspended) primary = null;
  else if (isDraft) primary = { label: busy === "status" ? "Publishing…" : "Publish", icon: Send, onClick: () => setStatus("active"), disabled: busy === "status" };
  else if (revealInProgress) primary = { label: "Continue live reveal", icon: Radio, href: livePath };
  else if (ended) {
    if (unclaimed > 0) primary = { label: "Redeem a claim code", icon: Ticket, href: "/lucky-draws/redeem" };
    else if (drawType === "live_online" && latestDraw) primary = { label: "See the reveal", icon: Radio, href: livePath };
  } else if (entriesClosed && openDraw) {
    if (drawType === "physical") primary = { label: "Pick winners", icon: Trophy, href: `/lucky-draws/${id}/pick` };
    else if (drawType === "live_online") primary = { label: "Go to live reveal", icon: Radio, href: livePath };
    else primary = { label: "Run draw", icon: Trophy, onClick: openRun, disabled: busy !== "" };
  } else if (campaign.status === "paused") primary = { label: busy === "status" ? "Opening…" : "Resume entries", icon: Play, onClick: () => setStatus("active"), disabled: busy === "status" };
  else if (canAddEntries) primary = { label: "Add entry", icon: Plus, onClick: () => setShowAddEntry(true) };
  // While entries are open, the main job is getting customers to scan: the QR codes and 6-digit codes.
  else if (takesQr && entriesOpen) primary = { label: "Customer QR & codes", icon: KeyRound, href: qrDeskPath };
  else if (takesQr) primary = { label: busy === "qr" ? "Loading…" : "QR code", icon: QrCode, onClick: () => openQr(), disabled: busy === "qr" };

  // Everything else the owner can do here, as rows (the review step's list style).
  const actions = [];
  if (takesQr && !isDraft && !ended && primary?.icon !== QrCode) actions.push({ key: "qr", icon: QrCode, label: "Printed QR code", sub: "One per store, for the counter", onClick: () => openQr(), disabled: busy === "qr" });
  if (takesQr && entriesOpen && primary?.href !== qrDeskPath) {
    actions.push({ key: "qrDesk", icon: KeyRound, label: "Customer QR & codes", sub: "6-digit codes for the printed QR, or a live QR screen", href: qrDeskPath });
  }
  if (canAddEntries && primary?.icon !== Plus) actions.push({ key: "add", icon: Plus, label: "Add entry", onClick: () => setShowAddEntry(true) });
  if (drawType === "live_online" && !isDraft && primary?.href !== livePath) actions.push({ key: "live", icon: Radio, label: "Live reveal", sub: `Reveal ${formatDayTime(reveal)}`, href: livePath });
  if (canExtend) actions.push({ key: "extend", icon: CalendarPlus, label: "Extend dates", sub: entriesClosed ? `Draw ${formatDayTime(reveal)}` : `Entries close ${formatDayTime(campaign.endDate)}`, onClick: () => setShowExtend(true) });
  if (campaign.status === "active" && !entriesClosed) actions.push({ key: "pause", icon: Pause, label: "Pause entries", onClick: () => setStatus("paused"), disabled: busy === "status", tone: styles.rowIconMuted });
  if (winners.length > 0 && primary?.icon !== Ticket) actions.push({ key: "redeem", icon: Ticket, label: "Redeem a claim code", href: "/lucky-draws/redeem" });
  if (canEdit) actions.push({ key: "edit", icon: Pencil, label: isDraft ? "Edit draft" : "Edit draw", sub: isDraft ? "Anything can change" : "Name, banner, prizes and entry form", href: `/lucky-draws/${id}/edit` });
  if (!isDraft && !cancelled) actions.push({ key: "results", icon: Eye, label: "Results page", href: `/lucky-draw/${id}/reveal`, external: true, tone: styles.rowIconNavy });
  if (canEdit) actions.push({ key: "cancel", icon: XCircle, label: "Cancel lucky draw", sub: "Stops entries; the draw never runs", onClick: () => setShowCancel(true), tone: styles.rowIconMuted });
  if (detail.canDelete) actions.push({ key: "delete", icon: Trash2, label: "Delete lucky draw", sub: "Nobody has entered yet, so it can be removed for good", onClick: () => { setDeleteError(""); setShowDelete(true); }, tone: styles.rowIconMuted });

  return (
    <div className={`${styles.container} ${styles.containerCentered}`}>
      <div className={styles.column}>
        <PageHead title={campaign.name} back={{ href: "/lucky-draws", label: "All lucky draws" }} aside={primary && primaryButton(primary)}>
          <span className={`${styles.pill} ${styles[`pill_${stage.tone}`]}`}>{stage.label}</span>
          <span className={styles.typeChip}><DrawIcon size={14} aria-hidden="true" />{DRAW_TYPE_LABEL[drawType]}</span>
        </PageHead>
        <StepBar steps={progress.steps} done={progress.done} current={progress.current} label="Draw progress" />

        {arrival?.kind === "published" && (
          <div className={styles.okBox} role="status">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span><strong>Published.</strong> Entries open {formatDayTime(campaign.startDate)}.{takesQr ? " Put the QR code at your counters." : ""}</span>
          </div>
        )}
        {arrival?.kind === "saved" && (
          <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span><strong>Changes saved.</strong></span></div>
        )}
        {suspended && (
          <p className={styles.notice} role="status">
            <AlertTriangle size={16} aria-hidden="true" />
            <span><strong>Suspended by ScratchX {formatDayTime(campaign.suspendedAt)}.</strong>{campaign.suspendReason ? ` ${campaign.suspendReason}` : ""} Entries and the draw are on hold. Contact support.</span>
          </p>
        )}
        {cancelled && (
          <p className={styles.notice} role="status">
            <XCircle size={16} aria-hidden="true" />
            <span><strong>Cancelled {formatDayTime(campaign.cancelledAt)}.</strong>{campaign.cancelReason ? ` ${campaign.cancelReason}` : ""} Entries are kept but the draw will not run.</span>
          </p>
        )}
        {arrival?.kind === "picked" && (
          <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span><strong>Winners saved.</strong> Each one gets an SMS and email with a claim code.</span></div>
        )}
        {arrival?.kind === "draft" && (
          <p className={styles.notice} role="status"><AlertTriangle size={16} aria-hidden="true" /><span><strong>Saved as a draft.</strong> Not published: {arrival.message}</span></p>
        )}
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        {notice && <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span>{notice}</span></div>}

        <div className={styles.tabs} role="tablist" aria-label="Lucky draw sections">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" id={`ld-tab-${key}`} aria-selected={tab === key} aria-controls="ld-tab-panel" className={`${styles.tab} ${tab === key ? styles.tabOn : ""}`} onClick={() => setTab(key)}>
              {label}
              {key === "winners" && winners.length > 0 && <span className={styles.tabCount}>{formatNumber(winners.length)}</span>}
            </button>
          ))}
        </div>

        <div id="ld-tab-panel" role="tabpanel" aria-labelledby={`ld-tab-${tab}`} className={styles.stack}>
        {tab === "overview" && (
          <>
        <section className={styles.summaryCard} aria-label="Details">
          {campaign.description && <p className={styles.summaryDesc}>{campaign.description}</p>}
          <dl className={styles.factGrid} style={campaign.description ? undefined : { borderTop: 0, paddingTop: 0 }}>
            <div><dt>Entries</dt><dd>{formatNumber(openDraw?.entryCount ?? latestDraw?.entryCount ?? 0)}</dd></div>
            <div><dt>Customers</dt><dd>{formatNumber(openDraw?.customerCount ?? latestDraw?.customerCount ?? 0)}</dd></div>
            {ended && latestDraw ? (
              <div><dt>Winners</dt><dd>{formatNumber(latestDraw.winnerCount)} of {formatNumber(totals.totalWinners)}</dd></div>
            ) : (
              <div><dt>{entriesClosed ? "Draw in" : "Entries close in"}</dt><dd>{isDraft ? "—" : countdown}</dd></div>
            )}
            <div><dt>Prize pool</dt><dd>{formatINR(totals.totalValue)}</dd></div>
            {LUCKY_DRAW_COUNTER_ENTRIES_ENABLED ? (
              <div><dt>Min. bill</dt><dd>{campaign.minBillAmount > 0 ? formatINR(campaign.minBillAmount) : "Any bill"}</dd></div>
            ) : (
              <div><dt>Entries</dt><dd>By QR, one per customer</dd></div>
            )}
            <div><dt>Stores</dt><dd>{campaign.assignedStores.map((s) => s.storeName).join(", ")}</dd></div>
          </dl>
        </section>

        {actions.length > 0 && (
          <section aria-labelledby="ld-manage-title">
            <div className={styles.listHead}><h2 className={styles.listTitle} id="ld-manage-title">Manage</h2></div>
            <div className={styles.rowList}>
              {actions.map(({ key, ...action }) => <ActionRow key={key} {...action} />)}
            </div>
          </section>
        )}

          </>
        )}

        {tab === "prizes" && (
          <>
        <section aria-labelledby="ld-prizes-title">
          <div className={styles.listHead}>
            <h2 className={styles.listTitle} id="ld-prizes-title">Prizes</h2>
            {drawType === "live_online" && <span className={styles.listCount}>Smallest revealed first</span>}
          </div>
          <ul className={styles.rowList}>
            {prizes.map((prize) => {
              const Icon = levelIcon(prize.rank);
              const quantity = prize.quantity || 1;
              return (
                <li key={prize.rank} className={styles.row}>
                  {prize.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className={styles.rowIcon} src={prize.imageUrl} alt="" />
                  ) : (
                    <span className={styles.rowIcon}><Icon size={20} aria-hidden="true" /></span>
                  )}
                  <span className={styles.rowMain}>
                    <strong>{prize.prizeDescription}</strong>
                    <span>{prizeLevelLabel(prize.rank)}</span>
                  </span>
                  <span className={styles.rowSide}>
                    <strong>{formatINR((prize.prizeValue || 0) * quantity)}</strong>
                    <span>{formatNumber(quantity)} × {formatINR(prize.prizeValue || 0)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className={`${styles.summaryPool} ${styles.poolAfterList}`}>
            <span>Prize pool</span>
            <strong>{formatINR(totals.totalValue)}</strong>
            <span className={styles.summaryPoolSub}>{formatNumber(totals.totalWinners)} winner{totals.totalWinners === 1 ? "" : "s"}</span>
          </div>
        </section>

            {canEdit && <Link href={`/lucky-draws/${id}/edit`} className={styles.secondaryButton}><Pencil size={16} aria-hidden="true" />Edit prizes</Link>}
          </>
        )}

        {tab === "stores" && (
          <section aria-labelledby="ld-stores-title">
            <div className={styles.listHead}><h2 className={styles.listTitle} id="ld-stores-title">Participating stores<span className={styles.listCount}> · {formatNumber(campaign.assignedStores.length)}</span></h2></div>
            <ul className={styles.rowList}>
              {campaign.assignedStores.map((s) => (
                <li key={String(s.storeId)} className={styles.row}>
                  <span className={styles.rowIcon}><Store size={20} aria-hidden="true" /></span>
                  <span className={styles.rowMain}>
                    <strong>{s.storeName}</strong>
                    <span>{[s.address, s.city].filter(Boolean).join(", ") || "—"}</span>
                    {s.status !== "active" && <span>Not taking entries</span>}
                  </span>
                  {takesQr && !isDraft && !ended && s.status === "active" && (
                    <span className={styles.rowSide}>
                      <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => openQr(s.storeId)} disabled={busy === "qr"}>
                        <QrCode size={14} aria-hidden="true" />Printed QR
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {takesQr ? (
              !isDraft && !ended ? (
                <div className={styles.rowList} style={{ marginTop: 16 }}>
                  <ActionRow icon={KeyRound} label="Customer codes" sub="A 6-digit code for each customer at the printed QR" href={`/lucky-draws/qr?campaign=${id}`} />
                  <ActionRow icon={MonitorSmartphone} label="Live QR screen" sub="A QR on a tablet or TV that changes every 30 seconds" href={`/lucky-draws/qr?campaign=${id}`} />
                </div>
              ) : (
                <p className={styles.muted} style={{ marginTop: 12 }}>{isDraft ? "QR codes are ready once the draw is published." : "This draw no longer takes entries."}</p>
              )
            ) : (
              <p className={styles.muted} style={{ marginTop: 12 }}>This draw has no customer QR code.</p>
            )}
          </section>
        )}

        {tab === "entries" &&
          (isDraft ? (
            <p className={styles.muted}>Entries start once the draw is published.</p>
          ) : (
            <EntriesTable
              campaignId={id}
              stores={campaign.assignedStores}
              refreshKey={entriesKey}
              canChangeStatus={!ended && !drawRun}
              canAdd={canAddEntries}
              onAdd={() => setShowAddEntry(true)}
            />
          ))}

        {tab === "winners" && (
          <WinnersPanel winners={winners} prizes={campaign.prizeTiers} drawDate={latestDraw?.executedAt} redrawRequests={detail.redrawRequests || []} onChanged={load} />
        )}

        {tab === "reports" && (isDraft ? <p className={styles.muted}>Reports start once the draw is published.</p> : <ReportPanel campaignId={id} refreshKey={entriesKey} />)}
        </div>

        {tab === "overview" && <section aria-labelledby="ld-history-title">
          <div className={styles.listHead}><h2 className={styles.listTitle} id="ld-history-title">History</h2></div>
          <ul className={styles.rowList}>
            {history.map((change, i) => (
              <li key={`${change.changedAt}-${i}`} className={styles.row}>
                <span className={`${styles.rowIcon} ${styles.rowIconMuted}`}><CalendarClock size={20} aria-hidden="true" /></span>
                <span className={styles.rowMain}>
                  <strong>{HISTORY_LABEL[change.kind] || HISTORY_LABEL.draw}</strong>
                  <span>{formatDayTime(change.previousDate)} → {formatDayTime(change.newDate)}</span>
                  {(change.reason || change.entrantsNotified) && (
                    <span>{[change.reason, change.entrantsNotified ? `${formatNumber(change.entrantsNotifiedCount)} told` : ""].filter(Boolean).join(" · ")}</span>
                  )}
                </span>
                <span className={styles.rowSide}><span>{formatDay(change.changedAt)}</span></span>
              </li>
            ))}
            {latestDraw && (
              <li className={styles.row}>
                <span className={`${styles.rowIcon} ${styles.rowIconGreen}`}><Trophy size={20} aria-hidden="true" /></span>
                <span className={styles.rowMain}>
                  <strong>{ranLabel}</strong>
                  <span>{formatNumber(latestDraw.winnerCount)} winners from {pluralEntries(latestDraw.entryCount)}</span>
                </span>
                <span className={styles.rowSide}><span>{formatDateTime(latestDraw.executedAt)}</span></span>
              </li>
            )}
            <li className={styles.row}>
              <span className={`${styles.rowIcon} ${styles.rowIconMuted}`}><Send size={20} aria-hidden="true" /></span>
              <span className={styles.rowMain}><strong>Lucky draw created</strong></span>
              <span className={styles.rowSide}><span>{formatDateTime(campaign.createdAt)}</span></span>
            </li>
          </ul>
        </section>}

        {primary && <div className={`${styles.wizardFoot} ${styles.phoneFoot}`}>{primaryButton(primary)}</div>}
      </div>

      {showExtend && (
        <ExtendSheet
          isOpen
          campaign={campaign}
          openDraw={openDraw}
          onClose={() => setShowExtend(false)}
          onSaved={async (result) => {
            setShowExtend(false);
            const moved = result.revealMoved ? ` Draw ${formatDayTime(result.draw?.drawDate || result.campaign.revealDate)}.` : "";
            const told = result.notifiedCount ? ` ${formatNumber(result.notifiedCount)} customer${result.notifiedCount === 1 ? "" : "s"} told.` : "";
            setNotice(`Dates updated. Entries close ${formatDayTime(result.campaign.endDate)}.${moved}${told}`);
            await load();
          }}
        />
      )}

      <Sheet
        isOpen={!!qr}
        title="Printed QR code"
        onClose={() => setQr(null)}
        footer={
          <div className={styles.actions}>
            <button type="button" className={styles.secondaryButton} onClick={() => setQr(null)}>Close</button>
            {qr && <a className={styles.primaryButton} href={qr.dataUrl} download={qrFileName}>Download PNG</a>}
          </div>
        }
      >
        {qr && (
          <div className={styles.qrSheet}>
            {qrStores.length > 1 && (
              <div className={`${styles.field} ${styles.qrStoreField}`}>
                <label className={styles.label} htmlFor="ld-qr-store">Store</label>
                <SelectMenu
                  id="ld-qr-store"
                  value={String(qrStore?.storeId || "")}
                  options={qrStores.map((s) => ({ value: String(s.storeId), label: s.storeName, icon: Store }))}
                  onChange={(storeId) => openQr(storeId)}
                />
              </div>
            )}
            <p className={styles.muted} style={{ margin: 0 }}>
              Print this at {qrStore ? qrStore.storeName : "the store"}. After scanning, the customer types a 6-digit code your staff create in{" "}
              <Link href={`/lucky-draws/qr?campaign=${id}`}>Customer codes &amp; live QR</Link>. A code from another store does not work here.
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={styles.qr} src={qr.dataUrl} alt={`QR code for the lucky draw entry page${qrStore ? `, ${qrStore.storeName}` : ""}`} style={busy === "qr" ? { opacity: 0.4 } : undefined} />
          </div>
        )}
      </Sheet>

      <ConfirmModal
        isOpen={showRun}
        title="Run the draw now?"
        confirmLabel="Yes, run the draw"
        busyLabel="Drawing…"
        busy={busy === "run"}
        error={runError}
        onConfirm={runNow}
        onClose={() => setShowRun(false)}
      >
        <p className={styles.muted} style={{ margin: 0 }}>
          Picks {formatNumber(totals.totalWinners)} winner{totals.totalWinners === 1 ? "" : "s"} at random from the eligible entries ({pluralEntries(openDraw?.entryCount ?? 0)}) and sends each a claim code. Each customer can win once. This can&rsquo;t be undone.
        </p>
      </ConfirmModal>

      <ConfirmModal
        isOpen={showDelete}
        title="Delete this lucky draw?"
        confirmLabel="Delete"
        busyLabel="Deleting…"
        busy={busy === "delete"}
        error={deleteError}
        danger
        onConfirm={async () => {
          setBusy("delete");
          setDeleteError("");
          try {
            await api(`/api/lucky-draws/campaigns/${id}`, { method: "DELETE" });
            window.location.assign("/lucky-draws");
          } catch (err) {
            setDeleteError(err.message);
            setBusy("");
          }
        }}
        onClose={() => setShowDelete(false)}
      >
        <p className={styles.muted} style={{ margin: 0 }}>
          <strong>{campaign.name}</strong> will be removed for good, with its QR codes. Nobody has entered it yet. This can&rsquo;t be undone.
        </p>
      </ConfirmModal>

      {showCancel && (
        <CancelSheet
          campaign={campaign}
          onClose={() => setShowCancel(false)}
          onCancelled={async () => {
            setShowCancel(false);
            setNotice("Lucky draw cancelled.");
            await load();
          }}
        />
      )}

      <AddEntryModal
        isOpen={showAddEntry}
        draw={entryDraw}
        onClose={() => {
          setShowAddEntry(false);
          load();
        }}
        onSaved={() => setEntriesKey((k) => k + 1)}
      />
    </div>
  );
}

export default function LuckyDrawDetailPage() {
  return (
    <FlagGate>
      <LuckyDrawDetail />
    </FlagGate>
  );
}
