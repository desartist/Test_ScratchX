"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, AlertTriangle, CalendarClock, CalendarDays, CalendarPlus, CheckCircle2, ChevronLeft, Clock, Eye, FileDown, Gift, IndianRupee, KeyRound, Mail, MonitorSmartphone, Pause, Pencil, Play, Plus, QrCode, Radio, Send, Settings2, Store, Ticket, Trash2, Trophy, Users, XCircle } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ActionRow from "@/components/luckyDraw/ActionRow";
import AddEntryModal from "@/components/luckyDraw/AddEntryModal";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import { BADGE_VARIANT } from "@/components/luckyDraw/LuckyDrawCard";
import Badge from "@/components/dashboard/Badge";
import tabStyles from "@/components/dashboard/FilterTabs.module.css";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import Sheet from "@/components/luckyDraw/Sheet";
import PrintedQrSheet from "@/components/luckyDraw/PrintedQrSheet";
import CustomerCodeSheet from "@/components/luckyDraw/CustomerCodeSheet";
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
import d from "./detail.module.css";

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
  // The two entry tools (Customer code, Live QR screen): the store they're for, and the open code sheet.
  const [toolStoreId, setToolStoreId] = useState("");
  const [codeStoreId, setCodeStoreId] = useState(null);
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
    // "Extend" in a list card's menu opens the Extend dates sheet straight away.
    if (params.get("extend")) setShowExtend(true);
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
      <div className={d.container}>
        <Link href="/lucky-draws" className={d.back}><ChevronLeft size={16} aria-hidden="true" />Back</Link>
        {error ? <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p> : <p className={styles.loading}>Loading lucky draw…</p>}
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
  const history = [...(openDraw?.dateHistory || [])].reverse();
  const daysLeft = daysUntil(entriesClosed ? reveal : campaign.endDate, today);
  const countdown = stage.key === "live" ? "Live now" : stage.key === "due" ? "Now" : reveal <= today && entriesClosed ? "Due" : daysLeft === 0 ? "Today" : pluralDays(daysLeft);
  const unclaimed = winners.filter((w) => winnerStatus(w) === "pending").length;
  const entryDraw = {
    _id: campaign._id,
    name: campaign.name,
    minBillAmount: campaign.minBillAmount,
    stores: campaign.assignedStores.filter((s) => s.status === "active").map((s) => ({ storeId: s.storeId, storeName: s.storeName, city: s.city || "" })),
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
  const toolStore = qrStores.find((s) => String(s.storeId) === String(toolStoreId)) || qrStores[0] || null;
  const liveScreenHref = (storeId) => `/lucky-draws/qr/live?campaign=${id}${storeId ? `&store=${encodeURIComponent(String(storeId))}` : ""}`;
  const qrFileName = `lucky-draw-${id}${qrStore ? `-${qrStore.storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : ""}.${qr?.format === "svg" ? "svg" : "png"}`;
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
    if (drawType === "physical") primary = { label: openDraw.picking?.startedAt ? "Continue picking winners" : "Pick winners", icon: Trophy, href: `/lucky-draws/${id}/pick` };
    else if (drawType === "live_online") primary = { label: "Go to live reveal", icon: Radio, href: livePath };
    else primary = { label: "Run draw", icon: Trophy, onClick: openRun, disabled: busy !== "" };
  } else if (campaign.status === "paused") primary = { label: busy === "status" ? "Opening…" : "Resume entries", icon: Play, onClick: () => setStatus("active"), disabled: busy === "status" };
  else if (canAddEntries) primary = { label: "Add entry", icon: Plus, onClick: () => setShowAddEntry(true) };
  // While entries are open, the main job is getting customers in: a 6-digit code for the printed QR,
  // or the live QR screen. Both buttons sit right here.
  else if (takesQr && entriesOpen) primary = { kind: "qrTools" };
  else if (takesQr) primary = { label: busy === "qr" ? "Loading…" : "QR code", icon: QrCode, onClick: () => openQr(), disabled: busy === "qr" };

  // Everything else the owner can do here, as rows (the review step's list style).
  const actions = [];
  if (takesQr && !isDraft && !ended && primary?.icon !== QrCode) actions.push({ key: "qr", icon: QrCode, label: "Printed QR code", sub: "One per store, for the counter", onClick: () => openQr(), disabled: busy === "qr" });
  if (canAddEntries && primary?.icon !== Plus) actions.push({ key: "add", icon: Plus, label: "Add entry", onClick: () => setShowAddEntry(true) });
  if (drawType === "live_online" && !isDraft && primary?.href !== livePath) actions.push({ key: "live", icon: Radio, label: "Live reveal", sub: `Reveal ${formatDayTime(reveal)}`, href: livePath });
  // Physical draws: the slips the owner prints, cuts and puts in the bowl (name and entry ID only).
  if (drawType === "physical" && !isDraft && !cancelled && (openDraw?.entryCount ?? 0) > 0) actions.push({ key: "slips", icon: FileDown, label: "Entry slips (PDF)", sub: entriesClosed ? "Name and entry ID, ready to print and cut" : "Entries are still open: later entries won't be on it", href: `/api/lucky-draws/campaigns/${id}/slips`, download: true });
  if (canExtend) actions.push({ key: "extend", icon: CalendarPlus, label: "Extend dates", sub: entriesClosed ? `Draw ${formatDayTime(reveal)}` : `Entries close ${formatDayTime(campaign.endDate)}`, onClick: () => setShowExtend(true) });
  if (campaign.status === "active" && !entriesClosed) actions.push({ key: "pause", icon: Pause, label: "Pause entries", onClick: () => setStatus("paused"), disabled: busy === "status", tone: styles.rowIconMuted });
  if (winners.length > 0 && primary?.icon !== Ticket) actions.push({ key: "redeem", icon: Ticket, label: "Redeem a claim code", href: "/lucky-draws/redeem" });
  if (canEdit) actions.push({ key: "edit", icon: Pencil, label: isDraft ? "Edit draft" : "Edit draw", sub: isDraft ? "Anything can change" : "Name, banner, prizes and entry form", href: `/lucky-draws/${id}/edit` });
  if (!isDraft && !cancelled) actions.push({ key: "results", icon: Eye, label: "Results page", href: `/lucky-draw/${id}/reveal`, external: true, tone: styles.rowIconNavy });
  if (canEdit) actions.push({ key: "cancel", icon: XCircle, label: "Cancel lucky draw", sub: "Stops entries; the draw never runs", onClick: () => setShowCancel(true), tone: styles.rowIconMuted });
  if (detail.canDelete) actions.push({ key: "delete", icon: Trash2, label: "Delete lucky draw", sub: "Nobody has entered yet, so it can be removed for good", onClick: () => { setDeleteError(""); setShowDelete(true); }, tone: styles.rowIconMuted });

  // The QR tools sit in their own sidebar card (as the Campaign page's QR card); the rest under Manage.
  const qrRows = [];
  if (takesQr && !isDraft && !ended) qrRows.push({ key: "qr", icon: QrCode, label: "Printed QR code", sub: "One per store, for the counter", onClick: () => openQr(), disabled: busy === "qr" });
  // Not repeated when it is already the main button in the overview card.
  if (takesQr && entriesOpen && primary?.kind !== "qrTools") {
    qrRows.push({ key: "code", icon: KeyRound, label: "Customer code", sub: "6-digit code for the printed QR", onClick: () => setCodeStoreId(String(toolStore?.storeId || "")) });
    qrRows.push({ key: "liveQr", icon: MonitorSmartphone, label: "Live QR screen", sub: "For a tablet or TV; no code needed", href: liveScreenHref(toolStore?.storeId) });
  }
  const manage = actions.filter((a) => a.key !== "qr");
  const entryCount = openDraw?.entryCount ?? latestDraw?.entryCount ?? 0;
  const customerCount = openDraw?.customerCount ?? latestDraw?.customerCount ?? 0;
  const storeCount = campaign.assignedStores.length;
  const timeFact = ended
    ? latestDraw
      ? { bold: `${formatNumber(latestDraw.winnerCount)} of ${formatNumber(totals.totalWinners)}`, rest: "winners" }
      : { bold: stage.label, rest: "" }
    : isDraft
      ? { bold: "Not", rest: "published" }
      : { bold: countdown, rest: /day/.test(countdown) ? (entriesClosed ? "to the draw" : "left to enter") : "" };
  // The description only when it says something the name doesn't.
  const description = (campaign.description || "").trim();
  const showDescription = !!description && description.toLowerCase() !== (campaign.name || "").trim().toLowerCase();
  // One fact in Draw details: icon tile, small label, value.
  const fact = (Icon, label, value) => (
    <div key={label} className={d.fact}>
      <span className={d.factIcon}><Icon size={18} aria-hidden="true" /></span>
      <span className={d.factText}>
        <span className={d.factLabel}>{label}</span>
        <span className={d.factValue}>{value}</span>
      </span>
    </div>
  );
  // Cancel and Delete sit apart at the bottom of Manage.
  const DANGER = ["cancel", "delete"];
  const manageMain = manage.filter((a) => !DANGER.includes(a.key));
  const manageDanger = manage.filter((a) => DANGER.includes(a.key));

  return (
    <div className={d.container}>
      <Link href="/lucky-draws" className={d.back}><ChevronLeft size={16} aria-hidden="true" />Back</Link>

      <div className={d.banners}>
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
      </div>

      {/* The QR and Manage cards belong to Overview; the other tabs use the full width. */}
      <div className={`${d.layout} ${tab === "overview" ? "" : d.layoutFull}`}>
        {/* ── Main column ── */}
        <div className={d.main}>
          <section className={d.card} aria-label="Overview">
            <div className={d.overviewTop}>
              <h1 className={d.overviewName}>{campaign.name}</h1>
              <Badge label={stage.label} variant={BADGE_VARIANT[stage.tone] || "default"} />
            </div>
            {/* Each fact once: dates are on the step bar, the draw type in Draw details. */}
            {showDescription && <p className={d.overviewDesc}>{campaign.description}</p>}
            <div className={d.stats} role="group" aria-label="Key numbers">
              {[
                { icon: Clock, value: timeFact.bold, label: timeFact.rest || "Timing" },
                { icon: Users, value: formatNumber(entryCount), label: entryCount === 1 ? "Entry" : "Entries" },
                { icon: Store, value: formatNumber(storeCount), label: storeCount === 1 ? "Store" : "Stores" },
                { icon: IndianRupee, value: formatINR(totals.totalValue), label: "Prize pool" },
              ].map(({ icon: Icon, value, label }) => (
                <div key={label} className={d.stat}>
                  <span className={d.statIcon}><Icon size={18} aria-hidden="true" /></span>
                  <span className={d.statText}>
                    <strong className={d.statValue}>{value}</strong>
                    <span className={d.statLabel}>{label}</span>
                  </span>
                </div>
              ))}
            </div>
            <StepBar steps={progress.steps} done={progress.done} current={progress.current} label="Draw progress" />
            {primary?.kind === "qrTools" ? (
              <div className={d.qrTools}>
                {qrStores.length > 1 && (
                  <div className={d.toolStores} role="radiogroup" aria-label="Store">
                    {qrStores.map((s) => {
                      const on = String(s.storeId) === String(toolStore?.storeId);
                      return (
                        <button key={String(s.storeId)} type="button" role="radio" aria-checked={on} className={`${d.toolStore} ${on ? d.toolStoreOn : ""}`} onClick={() => setToolStoreId(String(s.storeId))}>
                          <Store size={14} aria-hidden="true" />{s.storeName}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className={d.toolButtons}>
                  <button type="button" className={styles.primaryButton} onClick={() => setCodeStoreId(String(toolStore?.storeId || ""))}>
                    <KeyRound size={16} aria-hidden="true" />Customer code
                  </button>
                  <Link href={liveScreenHref(toolStore?.storeId)} className={`${styles.secondaryButton} ${d.toolLive}`}>
                    <MonitorSmartphone size={16} aria-hidden="true" />Live QR screen
                  </Link>
                </div>
              </div>
            ) : (
              primary && <div className={d.overviewFoot}>{primaryButton(primary)}</div>
            )}
          </section>

          <div className={tabStyles.tabsContainer} role="tablist" aria-label="Lucky draw sections">
            {TABS.map(([key, label]) => (
              <button key={key} type="button" role="tab" id={`ld-tab-${key}`} aria-selected={tab === key} aria-controls="ld-tab-panel" className={`${tabStyles.tab} ${tab === key ? tabStyles.active : ""}`} onClick={() => setTab(key)}>
                <span>{label}</span>
                {key === "winners" && winners.length > 0 && <span className={d.tabCount}>{formatNumber(winners.length)}</span>}
              </button>
            ))}
          </div>

          <div id="ld-tab-panel" role="tabpanel" aria-labelledby={`ld-tab-${tab}`} className={styles.stack}>
            {tab === "overview" && (
              <>
                <section className={d.card} aria-labelledby="ld-details-title">
                  <div className={d.sectionHead}>
                    <h2 className={d.sectionTitle} id="ld-details-title">Draw details</h2>
                    {canEdit && <Link href={`/lucky-draws/${id}/edit`} className={`${styles.secondaryButton} ${styles.smallButton}`}><Pencil size={14} aria-hidden="true" />Edit</Link>}
                  </div>
                  {/* Status, entries, stores, prize pool and prizes to win are already in the card above. */}
                  <div className={d.facts}>
                    {fact(DrawIcon, "Draw type", DRAW_TYPE_LABEL[drawType])}
                    {campaign.entryRule === "one_per_bill"
                      ? fact(Ticket, "How customers enter", `By QR, one entry per bill${campaign.minBillAmount > 0 ? ` (${formatINR(campaign.minBillAmount)}+)` : ""}`)
                      : LUCKY_DRAW_COUNTER_ENTRIES_ENABLED
                        ? fact(Ticket, "Min. bill", campaign.minBillAmount > 0 ? formatINR(campaign.minBillAmount) : "Any bill")
                        : fact(QrCode, "How customers enter", "By QR, one entry per customer")}
                    {fact(CalendarDays, "Entries open", formatDayTime(campaign.startDate))}
                    {fact(CalendarClock, "Entries close", formatDayTime(campaign.endDate))}
                    {fact(Trophy, drawType === "live_online" ? "Reveal date" : "Draw date", formatDayTime(reveal))}
                    {/* One entry per customer: the customer count is the entry count above. */}
                    {campaign.entryRule === "one_per_bill" && fact(Users, "Customers", `${formatNumber(customerCount)} ${customerCount === 1 ? "customer" : "customers"}`)}
                    {fact(
                      Store,
                      storeCount === 1 ? "Store" : "Stores",
                      <span className={d.storeChips}>
                        {campaign.assignedStores.map((s) => (
                          <span key={String(s.storeId)} className={`${d.storeChip} ${s.status === "active" ? "" : d.storeChipOff}`}>{s.storeName}</span>
                        ))}
                      </span>,
                    )}
                  </div>
                </section>

                <section className={d.card} aria-labelledby="ld-history-title">
                  <div className={d.sectionHead}><h2 className={d.sectionTitle} id="ld-history-title">Activity</h2></div>
                  <ol className={d.timeline}>
                    {history.map((change, i) => (
                      <li key={`${change.changedAt}-${i}`} className={d.event}>
                        <span className={`${d.eventDot} ${d.dotBlue}`}><CalendarClock size={14} aria-hidden="true" /></span>
                        <span className={d.eventBody}>
                          <strong>{HISTORY_LABEL[change.kind] || HISTORY_LABEL.draw}</strong>
                          <span>{formatDayTime(change.previousDate)} → {formatDayTime(change.newDate)}</span>
                          {(change.reason || change.entrantsNotified) && (
                            <span>{[change.reason, change.entrantsNotified ? `${formatNumber(change.entrantsNotifiedCount)} told` : ""].filter(Boolean).join(" · ")}</span>
                          )}
                          <time dateTime={change.changedAt}>{formatDay(change.changedAt)}</time>
                        </span>
                      </li>
                    ))}
                    {latestDraw && (
                      <li className={d.event}>
                        <span className={`${d.eventDot} ${d.dotGreen}`}><Trophy size={14} aria-hidden="true" /></span>
                        <span className={d.eventBody}>
                          <strong>{ranLabel}</strong>
                          <span>{formatNumber(latestDraw.winnerCount)} winners from {pluralEntries(latestDraw.entryCount)}</span>
                          <time dateTime={latestDraw.executedAt}>{formatDateTime(latestDraw.executedAt)}</time>
                        </span>
                      </li>
                    )}
                    <li className={d.event}>
                      <span className={`${d.eventDot} ${d.dotOrange}`}><Send size={14} aria-hidden="true" /></span>
                      <span className={d.eventBody}>
                        <strong>Lucky draw created</strong>
                        <time dateTime={campaign.createdAt}>{formatDateTime(campaign.createdAt)}</time>
                      </span>
                    </li>
                  </ol>
                </section>
              </>
            )}

            {tab === "prizes" && (
              <section className={d.card} aria-labelledby="ld-prizes-title">
                <div className={d.sectionHead}>
                  <h2 className={d.sectionTitle} id="ld-prizes-title">Prizes</h2>
                  {canEdit && <Link href={`/lucky-draws/${id}/edit`} className={`${styles.secondaryButton} ${styles.smallButton}`}><Pencil size={14} aria-hidden="true" />Edit prizes</Link>}
                </div>
                <div className={`${d.stats} ${d.statsThree}`} role="group" aria-label="Prize totals">
                  {[
                    { icon: IndianRupee, value: formatINR(totals.totalValue), label: "Prize pool" },
                    { icon: Trophy, value: formatNumber(totals.totalWinners), label: totals.totalWinners === 1 ? "Winner" : "Winners" },
                    { icon: Gift, value: formatNumber(prizes.length), label: prizes.length === 1 ? "Prize level" : "Prize levels" },
                  ].map(({ icon: Icon, value, label }) => (
                    <div key={label} className={d.stat}>
                      <span className={d.statIcon}><Icon size={18} aria-hidden="true" /></span>
                      <span className={d.statText}>
                        <strong className={d.statValue}>{value}</strong>
                        <span className={d.statLabel}>{label}</span>
                      </span>
                    </div>
                  ))}
                </div>
                {drawType === "live_online" && <p className={d.sideText}>In the live reveal the smallest prize is shown first and the Grand Prize last.</p>}
                <ul className={d.tileGrid}>
                  {prizes.map((prize) => {
                    const Icon = levelIcon(prize.rank);
                    const quantity = prize.quantity || 1;
                    const tier = d[`tier${Math.min(prize.rank, 4)}`];
                    return (
                      <li key={prize.rank} className={d.tile}>
                        {prize.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img className={`${d.prizeMedia} ${tier}`} src={prize.imageUrl} alt="" />
                        ) : (
                          <span className={`${d.prizeMedia} ${tier}`}><Icon size={26} aria-hidden="true" /></span>
                        )}
                        <span className={d.tileBody}>
                          <span className={`${d.levelTag} ${tier}`}>{prizeLevelLabel(prize.rank)}</span>
                          <strong className={d.tileTitle}>{prize.prizeDescription}</strong>
                          <span className={d.tileSub}>{formatNumber(quantity)} × {formatINR(prize.prizeValue || 0)}</span>
                        </span>
                        <span className={d.tileValue}>
                          <strong>{formatINR((prize.prizeValue || 0) * quantity)}</strong>
                          <span>{quantity === 1 ? "1 winner" : `${formatNumber(quantity)} winners`}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {tab === "stores" && (
              <>
                <section className={d.card} aria-labelledby="ld-stores-title">
                  <div className={d.sectionHead}>
                    <h2 className={d.sectionTitle} id="ld-stores-title">Participating stores</h2>
                    <span className={d.sectionNote}>{formatNumber(storeCount)} store{storeCount === 1 ? "" : "s"}</span>
                  </div>
                  <ul className={d.tileGrid}>
                    {campaign.assignedStores.map((s) => {
                      const active = s.status === "active";
                      const qrReady = takesQr && !isDraft && !ended && active;
                      const state = !active ? ["Not taking entries", d.stateOff] : ended ? ["Closed", d.stateOff] : entriesOpen ? ["Taking entries", d.stateOn] : isDraft ? ["Not published", d.stateIdle] : ["Ready", d.stateIdle];
                      return (
                        <li key={String(s.storeId)} className={`${d.tile} ${d.storeTile}`}>
                          <span className={d.storeIcon}><Store size={22} aria-hidden="true" /></span>
                          <span className={d.tileBody}>
                            <strong className={d.tileTitle}>{s.storeName}</strong>
                            <span className={d.tileSub}>{[s.address, s.city].filter(Boolean).join(", ") || "No address added"}</span>
                            <span className={`${d.stateTag} ${state[1]}`}>{state[0]}</span>
                          </span>
                          {qrReady && (
                            <button type="button" className={d.qrButton} onClick={() => openQr(s.storeId)} disabled={busy === "qr"}>
                              <QrCode size={16} aria-hidden="true" />Printed QR
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {(!takesQr || isDraft || ended) && (
                    <p className={styles.emptyNote}>{!takesQr ? "This draw has no customer QR code." : isDraft ? "QR codes are ready once the draw is published." : "This draw no longer takes entries."}</p>
                  )}
                </section>

                {takesQr && (
                  <section className={d.card} aria-labelledby="ld-how-title">
                    <div className={d.sectionHead}><h2 className={d.sectionTitle} id="ld-how-title">How customers enter</h2></div>
                    <ol className={d.steps}>
                      <li>
                        <span className={d.stepIcon}><QrCode size={18} aria-hidden="true" /></span>
                        <span><strong>Scan the store&rsquo;s QR</strong><span>The printed QR at the counter, or the live QR screen that changes every 30 seconds.</span></span>
                      </li>
                      <li>
                        <span className={d.stepIcon}><KeyRound size={18} aria-hidden="true" /></span>
                        <span><strong>Prove they&rsquo;re in the store</strong><span>With the printed QR, they type a 6-digit code you create with Customer code on this page. The live QR needs no code.</span></span>
                      </li>
                      <li>
                        <span className={d.stepIcon}><Mail size={18} aria-hidden="true" /></span>
                        <span><strong>Confirm by email</strong><span>A 6-digit code is emailed to them; once entered they get their LD entry ID. One entry per customer.</span></span>
                      </li>
                    </ol>
                  </section>
                )}
              </>
            )}

            {tab === "entries" &&
              (isDraft ? (
                <section className={d.card}><p className={styles.emptyNote}>Entries start once the draw is published.</p></section>
              ) : (
                <EntriesTable
                  className={d.card}
                  campaignId={id}
                  stores={campaign.assignedStores}
                  refreshKey={entriesKey}
                  canChangeStatus={!ended && !drawRun}
                  canAdd={canAddEntries}
                  onAdd={() => setShowAddEntry(true)}
                />
              ))}

            {tab === "winners" && (
              <WinnersPanel className={d.card} winners={winners} prizes={campaign.prizeTiers} drawDate={latestDraw?.executedAt} redrawRequests={detail.redrawRequests || []} messagesPaused={!!detail.messagesPaused} onChanged={load} />
            )}

            {tab === "reports" &&
              (isDraft ? (
                <section className={d.card}><p className={styles.emptyNote}>Reports start once the draw is published.</p></section>
              ) : (
                <ReportPanel cardClassName={d.card} campaignId={id} refreshKey={entriesKey} />
              ))}
          </div>
        </div>

        {/* ── Sidebar ── */}
        {tab === "overview" && (
        <aside className={d.sidebar} aria-label="Lucky draw tools">
          {takesQr && (
            <section className={d.card} aria-labelledby="ld-qr-title">
              <div className={d.sideHead}><QrCode size={20} aria-hidden="true" /><h2 className={d.sideTitle} id="ld-qr-title">Customer QR</h2></div>
              {qrRows.length > 0 ? (
                <>
                  <p className={d.sideText}>Customers scan the store&rsquo;s QR and register themselves; their code comes by email.</p>
                  <div className={`${styles.rowList} ${d.flatList}`}>
                    {qrRows.map(({ key, ...row }) => <ActionRow key={key} {...row} />)}
                  </div>
                </>
              ) : (
                <p className={d.sideText}>{isDraft ? "QR codes are ready once the draw is published." : "This draw no longer takes entries."}</p>
              )}
            </section>
          )}

          {manage.length > 0 && (
            <section className={d.card} aria-labelledby="ld-manage-title">
              <div className={d.sideHead}><Settings2 size={20} aria-hidden="true" /><h2 className={d.sideTitle} id="ld-manage-title">Manage</h2></div>
              {manageMain.length > 0 && (
                <div className={`${styles.rowList} ${d.flatList}`}>
                  {manageMain.map(({ key, ...action }) => <ActionRow key={key} {...action} />)}
                </div>
              )}
              {manageDanger.length > 0 && (
                <div className={`${styles.rowList} ${d.flatList} ${d.dangerList}`}>
                  {manageDanger.map(({ key, ...action }) => <ActionRow key={key} {...action} tone={d.dangerIcon} />)}
                </div>
              )}
            </section>
          )}
        </aside>
        )}
      </div>

      {showExtend && canExtend && (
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

      <PrintedQrSheet
        qr={qr}
        drawName={campaign.name}
        stores={qrStores}
        store={qrStore}
        busy={busy === "qr"}
        fileName={qrFileName}
        onPickStore={(storeId) => openQr(storeId)}
        onClose={() => setQr(null)}
        entriesOpen={takesQr && entriesOpen}
        liveHref={liveScreenHref(qrStore?.storeId)}
        onCustomerCode={() => {
          setQr(null);
          setCodeStoreId(String(qrStore?.storeId || ""));
        }}
      />
      {codeStoreId !== null && <CustomerCodeSheet campaignId={id} storeId={codeStoreId || undefined} onClose={() => setCodeStoreId(null)} />}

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
