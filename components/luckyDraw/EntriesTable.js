"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Download, Mail, Phone, Search, Store, Users } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { ENTRY_STATUS_LABEL, TICKET_EMAIL_LABEL, VERIFICATION_LABEL } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import SkeletonTableRows from "@/components/ui/SkeletonTableRows";
import p from "./panels.module.css";
import t from "./entriesTable.module.css";

const PAGE_SIZE = 25;
/** "9876543210" → "+91 98765 43210" (other values as they are). */
const formatPhone = (phone) => (/^\d{10}$/.test(String(phone || "")) ? `+91 ${phone.slice(0, 5)} ${phone.slice(5)}` : phone || "");

// The Registered column, as on the Customers page: "22 Nov 2026" over "7:28 pm" (IST).
const dateOf = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const timeOf = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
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

/** Did this entry's ticket email go? Failed ones are tried again by the server, 3 times in all. */
function TicketEmail({ entry }) {
  if (!entry.customerEmail) return <span className={t.muted}>No email</span>;
  const { status, tries } = entry.ticketEmail || {};
  if (!status) return <span className={t.muted}>—</span>;
  return (
    <>
      <span className={`${t.badge} ${t[`mail_${status}`] || ""}`}>{TICKET_EMAIL_LABEL[status]}</span>
      {status === "failed" && <span className={t.muted}>Tried {tries} time{tries === 1 ? "" : "s"}</span>}
    </>
  );
}

/**
 * The Entries tab: search (LD id, number, mobile ending, name, email), filter by store, status and
 * date, page through, export CSV, and disqualify or reinstate entries before the draw.
 */
export default function EntriesTable({ campaignId, stores, refreshKey = 0, canChangeStatus = false, canAdd = false, onAdd, className = "" }) {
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
  // One-entry-per-bill draws (and counter entries) record a bill amount for each entry.
  const showBill = entries.some((e) => e.billAmount !== null && e.billAmount !== undefined);
  const columns = 6 + (showBill ? 1 : 0) + (canChangeStatus ? 1 : 0);
  const exportHref = `/api/lucky-draws/campaigns/${campaignId}/entries/export${filterString ? `?${filterString}` : ""}`;

  return (
    <section aria-labelledby="ld-entries-title" className={className}>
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

      {/* Search and status share a row; store (when there are several) and the dates go below. */}
      <div className={p.filters}>
        <div className={p.filterRow}>
          <label className={`${styles.searchBox} ${p.search}`}>
            <Search size={16} aria-hidden="true" />
            <input type="search" className={styles.input} placeholder="Search entries" title="Search by name, mobile, email or entry ID (SX-…)" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search entries" />
          </label>
          <div className={p.select}>
            <SelectMenu id="ld-entries-status" value={query.status} options={STATUS_OPTIONS} onChange={(value) => setFilter("status", value)} />
          </div>
        </div>
        <div className={p.filterRow}>
          {stores.length > 1 && (
            <div className={p.select}>
              <SelectMenu
                id="ld-entries-store"
                value={query.storeId}
                options={[{ value: "", label: "All stores" }, ...stores.map((s) => ({ value: String(s.storeId), label: s.storeName, icon: Store }))]}
                onChange={(value) => setFilter("storeId", value)}
              />
            </div>
          )}
          <label className={p.date}>
            <span>From</span>
            <input type="date" value={query.from} max={query.to || undefined} onChange={(e) => setFilter("from", e.target.value)} aria-label="Registered from" />
          </label>
          <label className={p.date}>
            <span>To</span>
            <input type="date" value={query.to} min={query.from || undefined} onChange={(e) => setFilter("to", e.target.value)} aria-label="Registered to" />
          </label>
        </div>
      </div>

      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      {!error && (
        <div className={`${t.tableSection} ${loading ? t.loading : ""}`}>
          <div className={t.tableScroll}>
            <table className={t.table}>
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  <th scope="col">Entry ID</th>
                  <th scope="col">Store</th>
                  {showBill && <th scope="col">Bill</th>}
                  <th scope="col">Status</th>
                  <th scope="col">Ticket email</th>
                  <th scope="col">Registered</th>
                  {canChangeStatus && <th scope="col" className={t.actionsCol}><span className={t.srOnly}>Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {!data ? (
                  <SkeletonTableRows rows={5} cols={columns} />
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={columns} className={t.emptyState}>
                      <Users size={32} aria-hidden="true" />
                      <p>{filtered ? "No entries match these filters." : "No entries yet. They appear here when customers scan the store QR."}</p>
                    </td>
                  </tr>
                ) : (
                  entries.map((e) => (
                    <tr key={e._id}>
                      <td>
                        <span className={t.customerName}>{e.customerName}</span>
                        {/* The owner's own customers: shown in full, as in the CSV and on the Customers page. */}
                        {e.customerPhone && (
                          <a className={t.contact} href={`tel:+91${e.customerPhone}`}>
                            <Phone size={13} aria-hidden="true" />
                            <span>{formatPhone(e.customerPhone)}</span>
                          </a>
                        )}
                        {e.customerEmail && (
                          <a className={t.contact} href={`mailto:${e.customerEmail}`} title={e.customerEmail}>
                            <Mail size={13} aria-hidden="true" />
                            <span>{e.customerEmail}</span>
                          </a>
                        )}
                      </td>
                      <td><span className={t.code}>{e.entryCode || `#${e.entryNumber}`}</span></td>
                      <td>
                        <span className={t.nowrap}>{e.storeName || "—"}</span>
                        <span className={t.muted}>{VERIFICATION_LABEL[e.verificationMode] || (e.source === "staff" ? VERIFICATION_LABEL.staff_entry : VERIFICATION_LABEL.legacy)}</span>
                      </td>
                      {showBill && <td>{e.billAmount !== null && e.billAmount !== undefined ? <span className={t.amount}>{formatINR(e.billAmount)}</span> : <span className={t.muted}>—</span>}</td>}
                      <td>
                        <span className={`${t.badge} ${t[`badge_${e.status}`] || ""}`}>{ENTRY_STATUS_LABEL[e.status] || e.status}</span>
                        {e.status === "disqualified" && e.statusReason && <span className={t.reason}>{e.statusReason}</span>}
                      </td>
                      <td><TicketEmail entry={e} /></td>
                      <td>
                        <span className={t.nowrap}>{dateOf.format(new Date(e.createdAt))}</span>
                        <span className={t.muted}>{timeOf.format(new Date(e.createdAt))}</span>
                      </td>
                      {canChangeStatus && (
                        <td className={t.actionsCol}>
                          {["eligible", "disqualified"].includes(e.status) && (
                            <button type="button" className={`${t.actionButton} ${e.status === "disqualified" ? "" : t.actionDanger}`} onClick={() => setChanging(e)}>
                              {e.status === "disqualified" ? "Reinstate" : "Disqualify"}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {data && entries.length > 0 && (
            <div className={t.pagination}>
              <span className={t.pageSummary}>
                {formatNumber(data.total)} {filtered ? "matching " : ""}entr{data.total === 1 ? "y" : "ies"}
              </span>
              {data.pages > 1 && (
                <nav className={t.pageControls} aria-label="Entries pages">
                  <button type="button" className={t.pageButton} disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>
                    Previous
                  </button>
                  <span className={t.pageLabel}>Page {data.page} of {data.pages}</span>
                  <button type="button" className={t.pageButton} disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>
                    Next
                  </button>
                </nav>
              )}
            </div>
          )}
        </div>
      )}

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
