"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Download, Search, Store } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { ENTRY_STATUS_LABEL, VERIFICATION_LABEL, formatDayTime, maskEmail, maskPhone } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

const PAGE_SIZE = 25;
const STATUS_OPTIONS = [{ value: "", label: "All statuses" }, ...Object.entries(ENTRY_STATUS_LABEL).map(([value, label]) => ({ value, label }))];

/** Disqualify an entry (with a reason) or make it eligible again. */
function EntryStatusSheet({ campaignId, entry, onClose, onSaved }) {
  const disqualifying = entry.status !== "disqualified";
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (disqualifying && !reason.trim()) {
      setError("Say why this entry is disqualified.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/lucky-draws/campaigns/${campaignId}/entries/${entry._id}`, {
        method: "PATCH",
        body: { status: disqualifying ? "disqualified" : "eligible", reason: reason.trim() },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title={disqualifying ? "Disqualify this entry?" : "Make this entry eligible again?"}
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={disqualifying ? styles.dangerButton : styles.primaryButton} onClick={save} disabled={saving}>
            {saving ? "Saving…" : disqualifying ? "Disqualify" : "Make eligible"}
          </button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          <strong>{entry.customerName}</strong> · {entry.entryCode || `#${entry.entryNumber}`}.{" "}
          {disqualifying ? "A disqualified entry is never drawn." : `Disqualified because: ${entry.statusReason || "no reason given"}.`}
        </p>
        {disqualifying && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="ld-entry-reason">Reason<span className={styles.required} aria-hidden="true">*</span></label>
            <input id="ld-entry-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Same person entered with two numbers" />
          </div>
        )}
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}

/**
 * The Entries tab: search (LD id, number, mobile ending, name, email), filter by store, status and
 * date, page through, export CSV, and disqualify or reinstate entries before the draw.
 */
export default function EntriesTable({ campaignId, stores, refreshKey = 0, canChangeStatus = false, canAdd = false, onAdd }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", storeId: "", status: "", from: "", to: "", page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [changing, setChanging] = useState(null);
  const [reload, setReload] = useState(0);

  // Search waits for a pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setQuery((q) => (q.q === search.trim() ? q : { ...q, q: search.trim(), page: 1 })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const params = new URLSearchParams();
  for (const key of ["q", "storeId", "status", "from", "to"]) if (query[key]) params.set(key, query[key]);
  const filterString = params.toString();

  // What is being asked for now; the table dims while the shown page is for an older request.
  const requestKey = `${filterString}|${query.page}|${refreshKey}|${reload}`;
  useEffect(() => {
    let cancelled = false;
    const pageParams = new URLSearchParams(filterString);
    pageParams.set("page", String(query.page));
    pageParams.set("limit", String(PAGE_SIZE));
    api(`/api/lucky-draws/campaigns/${campaignId}/entries?${pageParams}`)
      .then((result) => {
        if (cancelled) return;
        setData({ ...result, requestKey });
        setError("");
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [campaignId, filterString, query.page, requestKey]);
  const loading = !!data && data.requestKey !== requestKey;

  const setFilter = (key, value) => setQuery((q) => ({ ...q, [key]: value, page: 1 }));
  const filtered = !!filterString;
  const entries = data?.entries || [];
  const exportHref = `/api/lucky-draws/campaigns/${campaignId}/entries/export${filterString ? `?${filterString}` : ""}`;

  return (
    <section aria-labelledby="ld-entries-title">
      <div className={styles.listHead}>
        <h2 className={styles.listTitle} id="ld-entries-title">
          Customer entries{data ? <span className={styles.listCount}> · {formatNumber(data.overall)}</span> : null}
        </h2>
        <div className={styles.actions}>
          {canAdd && <button type="button" className={styles.textLink} onClick={onAdd}>Add entry</button>}
          <a className={`${styles.secondaryButton} ${styles.smallButton}`} href={exportHref} download>
            <Download size={14} aria-hidden="true" />Export CSV
          </a>
        </div>
      </div>

      <div className={styles.filterBar}>
        <label className={styles.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input type="search" className={styles.input} placeholder="Name, mobile, email or LD-… entry ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search entries" />
        </label>
        {stores.length > 1 && (
          <SelectMenu
            id="ld-entries-store"
            value={query.storeId}
            options={[{ value: "", label: "All stores" }, ...stores.map((s) => ({ value: String(s.storeId), label: s.storeName, icon: Store }))]}
            onChange={(value) => setFilter("storeId", value)}
          />
        )}
        <SelectMenu id="ld-entries-status" value={query.status} options={STATUS_OPTIONS} onChange={(value) => setFilter("status", value)} />
        <div className={styles.dateRange}>
          <label>
            <span className={styles.subLabel}>From</span>
            <input type="date" className={styles.input} value={query.from} max={query.to || undefined} onChange={(e) => setFilter("from", e.target.value)} />
          </label>
          <label>
            <span className={styles.subLabel}>To</span>
            <input type="date" className={styles.input} value={query.to} min={query.from || undefined} onChange={(e) => setFilter("to", e.target.value)} />
          </label>
        </div>
      </div>

      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      {!data && !error && <p className={styles.muted}>Loading…</p>}
      {data && entries.length === 0 && <p className={styles.muted}>{filtered ? "No entries match these filters." : "No entries yet."}</p>}

      {entries.length > 0 && (
        <div className={`${styles.tableWrap} ${styles.tableCard}`} style={loading ? { opacity: 0.6 } : undefined}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Entry ID</th>
                <th scope="col">Customer</th>
                <th scope="col">Store</th>
                <th scope="col">Registered</th>
                <th scope="col">Status</th>
                {canChangeStatus && <th scope="col"><span className={styles.srOnly}>Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e._id}>
                  <td><span className={styles.mono}>{e.entryCode || `#${e.entryNumber}`}</span></td>
                  <td>
                    <strong>{e.customerName}</strong>
                    <span className={styles.cellSub}>{[maskPhone(e.customerPhone), maskEmail(e.customerEmail)].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td>
                    {e.storeName || "—"}
                    <span className={styles.cellSub}>{VERIFICATION_LABEL[e.verificationMode] || (e.source === "staff" ? VERIFICATION_LABEL.staff_entry : VERIFICATION_LABEL.legacy)}</span>
                  </td>
                  <td>{formatDayTime(e.createdAt)}</td>
                  <td>
                    <span className={`${styles.pill} ${styles[`pill_${e.status}`]}`}>{ENTRY_STATUS_LABEL[e.status] || e.status}</span>
                    {e.status === "disqualified" && e.statusReason && <span className={styles.cellSub}>{e.statusReason}</span>}
                  </td>
                  {canChangeStatus && (
                    <td>
                      {["eligible", "disqualified"].includes(e.status) && (
                        <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => setChanging(e)}>
                          {e.status === "disqualified" ? "Reinstate" : "Disqualify"}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pages > 1 && (
        <nav className={styles.pager} aria-label="Entries pages">
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>
            <ChevronLeft size={14} aria-hidden="true" />Previous
          </button>
          <span>
            Page {data.page} of {data.pages} · {formatNumber(data.total)} {filtered ? "matching" : ""} entr{data.total === 1 ? "y" : "ies"}
          </span>
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>
            Next<ChevronRight size={14} aria-hidden="true" />
          </button>
        </nav>
      )}
      <p className={styles.hint} style={{ marginTop: 8 }}>Mobile numbers are partly hidden here. The CSV export has them in full.</p>

      {changing && (
        <EntryStatusSheet
          campaignId={campaignId}
          entry={changing}
          onClose={() => setChanging(null)}
          onSaved={() => {
            setChanging(null);
            setReload((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
