"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Pencil, Search } from "lucide-react";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import Sheet from "@/components/luckyDraw/Sheet";
import { HistoryLine } from "@/components/luckyDraw/addon/HistoryPage";
import { dayLabel } from "@/lib/luckyDraw/addonText";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { istDay } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import u from "@/components/luckyDraw/addon/usage.module.css";

const PATH = "/api/admin/lucky-draws/addon";
const Failed = ({ message }) => message && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{message}</p>;

const FIELDS = [
  { key: "firstDay", label: "First day", type: "date" },
  { key: "lastDay", label: "Last day to activate", type: "date" },
  { key: "freeEntries", label: "Free entries", type: "number", min: 1 },
  { key: "freeDays", label: "Days they can be used", type: "number", min: 1 },
  { key: "termsVersion", label: "Terms version", type: "text", maxLength: 40 },
];

/** The offer as a form, in a box. Saving makes a new version. */
function OfferForm({ current, onSaved, onClose }) {
  const [form, setForm] = useState(() => Object.fromEntries(FIELDS.map(({ key }) => [key, String(current?.[key] ?? "")])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(PATH, { method: "POST", body: { ...form, version: current?.version || 0 } });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <ConfirmModal isOpen title={current ? "Change the offer" : "Set up the offer"} confirmLabel="Save offer" busyLabel="Saving…" busy={busy} error={error} onConfirm={save} onClose={onClose}>
      <div style={{ display: "grid", gap: 14 }}>
        {FIELDS.map(({ key, label, ...input }) => (
          <div key={key} className={styles.field}>
            <label className={styles.label} htmlFor={`ld-offer-${key}`}>{label}</label>
            <input id={`ld-offer-${key}`} className={styles.input} {...input} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
          </div>
        ))}
        <p className={styles.hint}>Retailers who already activated keep what they got. Smart plans bought before the first day keep Lucky Draw without an entry limit, so changing that day changes who has a limit.</p>
      </div>
    </ConfirmModal>
  );
}

function OfferCard({ data, canEdit, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [current] = data.versions;
  return (
    <section className={styles.tableCard} style={{ padding: 20, display: "grid", gap: 12 }} aria-label="Offer">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <strong>{current ? `${dayLabel(current.firstDay)} – ${dayLabel(current.lastDay)}` : "No offer yet"}</strong>
        {canEdit && <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />{current ? "Change offer" : "Set up offer"}</button>}
      </div>
      {current
        ? <span>{formatNumber(current.freeEntries)} free entries for {current.freeDays} days · Terms {current.termsVersion}</span>
        : <span className={styles.muted}>Until an offer is set up, Lucky Draw works by plan and entries are not counted.</span>}
      {!canEdit && <p className={styles.hint}>Only a Super Admin can change the offer.</p>}
      {saved && <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span>Offer saved.</span></div>}
      {data.versions.length > 0 && (
        <details>
          <summary>Changes ({data.versions.length})</summary>
          <ul className={styles.list} style={{ marginTop: 8 }}>
            {data.versions.map((v) => (
              <li key={v.version}>
                Version {v.version}: {dayLabel(v.firstDay)} – {dayLabel(v.lastDay)}, {formatNumber(v.freeEntries)} entries, {v.freeDays} days, terms {v.termsVersion}
                <span className={styles.cellSub}>{formatDateTime(v.savedAt)}{v.savedBy ? ` by ${v.savedBy}` : ""}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {editing && (
        <OfferForm
          current={current}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaved(true);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

/** One retailer's entries, line by line. */
function HistorySheet({ retailer, onClose }) {
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (after) => {
    setBusy(true);
    try {
      const page = await api(`${PATH}/${retailer.merchantId}${after ? `?after=${encodeURIComponent(after)}` : ""}`);
      setItems((all) => (after ? [...all, ...page.items] : page.items));
      setNext(page.next);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [retailer.merchantId]);
  useEffect(() => {
    load(null);
  }, [load]);
  return (
    <Sheet isOpen title={`Entries of ${retailer.name}`} onClose={onClose}>
      <Failed message={error} />
      {!items && !error && <p className={styles.loading}>Loading…</p>}
      {items && <ul className={u.lines}>{items.map((item) => <HistoryLine key={item.id} item={item} drawPath="/admin-lucky-draws" />)}</ul>}
      {(next || (error && !items)) && <button type="button" className={`${styles.secondaryButton} ${styles.listMore}`} disabled={busy} onClick={() => load(next)}>{busy ? "Loading…" : next ? "Show more" : "Try again"}</button>}
    </Sheet>
  );
}

/** The Lucky Draw add-on for the ScratchX team. Super Admins can change the offer; the rest is to read. */
export default function AddonTab({ canEdit }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", page: 1, reload: 0 });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery((q) => (q.q === search.trim() ? q : { ...q, q: search.trim(), page: 1 })), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let cancelled = false;
    api(`${PATH}?${new URLSearchParams({ q: query.q, page: String(query.page) })}`)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError("");
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [query]);

  if (!data) return error ? <Failed message={error} /> : <p className={styles.loading}>Loading…</p>;
  const { stats } = data;
  return (
    <section aria-label="Lucky Draw add-on" style={{ display: "grid", gap: 16 }}>
      <Failed message={error} />
      <OfferCard data={data} canEdit={canEdit} onChanged={() => setQuery((q) => ({ ...q, reload: q.reload + 1 }))} />
      <dl className={styles.statCards} aria-label="Add-on totals">
        {[
          ["Viewed", stats.viewed],
          ["Code sent", stats.started],
          ["Activated", stats.activated],
          ["Ran a draw", stats.live],
          ["Free used", stats.free.used],
          ["Free left", stats.free.left],
          ["Unused", stats.free.expired],
          ["Paid left", stats.paidLeft],
        ].map(([label, value]) => (
          <div key={label} className={styles.statCard}><dt title={label}>{label}</dt><dd>{formatNumber(value)}</dd></div>
        ))}
      </dl>
      <div className={styles.filterBar}>
        <label className={styles.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input type="search" className={styles.input} placeholder="Retailer name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search retailers" />
        </label>
      </div>
      {data.activations.length === 0 ? <p className={styles.muted}>{query.q ? "No retailers match." : "Nobody has activated it yet."}</p> : (
        <div className={`${styles.tableWrap} ${styles.tableCard}`}>
          <table className={styles.table}>
            <thead><tr>{["Retailer", "Activated", "Free used", "Free left", "Valid until", "Paid left", "Entries"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {data.activations.map((a) => (
                <tr key={a.merchantId}>
                  <td>{a.name}<span className={styles.cellSub}>Terms {a.termsVersion}</span></td>
                  <td>{dayLabel(istDay(a.activatedAt))}</td>
                  <td>{a.free ? `${formatNumber(a.free.used)} of ${formatNumber(a.free.granted)}` : "—"}</td>
                  <td>{formatNumber(a.free?.left || 0)}</td>
                  <td>{a.free ? dayLabel(a.free.lastDay) : "—"}{a.free?.expired && <span className={styles.cellSub}>Ended</span>}</td>
                  <td>{formatNumber(a.paidLeft)}</td>
                  <td><button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setOpen(a)} aria-label={`Entries of ${a.name}`}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.pages > 1 && (
        <nav className={styles.pager} aria-label="Pages">
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}><ChevronLeft size={14} aria-hidden="true" />Previous</button>
          <span>Page {data.page} of {data.pages} · {formatNumber(data.total)} retailers</span>
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>Next<ChevronRight size={14} aria-hidden="true" /></button>
        </nav>
      )}
      {open && <HistorySheet key={open.merchantId} retailer={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
