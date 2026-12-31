"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import FlagGate from "@/components/luckyDraw/FlagGate";
import PageHead from "@/components/luckyDraw/PageHead";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import AddonTab from "@/components/luckyDraw/admin/AddonTab";
import AuditList from "@/components/luckyDraw/admin/AuditList";
import RedrawRequests from "@/components/luckyDraw/admin/RedrawRequests";
import { LUCKY_DRAW_ADDON_ENABLED } from "@/lib/featureFlags";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_LABEL, drawStage, formatDay } from "@/lib/luckyDraw/display";
import styles from "../lucky-draws/luckyDraws.module.css";

const TABS = [
  ["draws", "Lucky draws"],
  ["requests", "Replacement requests"],
  ...(LUCKY_DRAW_ADDON_ENABLED === true ? [["addon", "Add-on"]] : []),
  ["audit", "Audit log"],
];
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...["draft", "active", "paused", "ended", "cancelled", "suspended"].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
];

function DrawsTab({ onStats }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", status: "", page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery((q) => (q.q === search.trim() ? q : { ...q, q: search.trim(), page: 1 })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ page: String(query.page) });
    if (query.q) params.set("q", query.q);
    if (query.status) params.set("status", query.status);
    api(`/api/admin/lucky-draws?${params}`)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        onStats(result.stats);
        setError("");
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [query, onStats]);

  return (
    <section aria-label="Lucky draws">
      <div className={styles.filterBar}>
        <label className={styles.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input type="search" className={styles.input} placeholder="Draw or retailer name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search draws or retailers" />
        </label>
        <SelectMenu id="ld-admin-status" value={query.status} options={STATUS_OPTIONS} onChange={(status) => setQuery((q) => ({ ...q, status, page: 1 }))} />
      </div>
      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      {!data && !error && <p className={styles.loading}>Loading…</p>}
      {data && data.campaigns.length === 0 && <p className={styles.muted}>No lucky draws match.</p>}
      {data && data.campaigns.length > 0 && (
        <div className={`${styles.tableWrap} ${styles.tableCard}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Lucky draw</th>
                <th scope="col">Retailer</th>
                <th scope="col">Period</th>
                <th scope="col">Stores</th>
                <th scope="col">Entries</th>
                <th scope="col">Winners</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => {
                const stage = drawStage(c);
                return (
                  <tr key={c._id}>
                    <td>
                      <Link className={styles.textLink} href={`/admin-lucky-draws/${c._id}`}>{c.name}</Link>
                      <span className={styles.cellSub}>{DRAW_TYPE_LABEL[c.drawType]}</span>
                    </td>
                    <td>{c.merchantName}</td>
                    <td>{formatDay(c.startDate)} – {formatDay(c.endDate)}</td>
                    <td>{formatNumber(c.storeCount)}</td>
                    <td>{formatNumber(c.entryCount)}</td>
                    <td>{formatNumber(c.winnerCount)}</td>
                    <td><span className={`${styles.pill} ${styles[`pill_${stage.tone}`]}`}>{stage.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && (
        <nav className={styles.pager} aria-label="Pages">
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>
            <ChevronLeft size={14} aria-hidden="true" />Previous
          </button>
          <span>Page {data.page} of {data.pages} · {formatNumber(data.total)} draws</span>
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>
            Next<ChevronRight size={14} aria-hidden="true" />
          </button>
        </nav>
      )}
    </section>
  );
}

function RequestsTab({ canDecide }) {
  const [status, setStatus] = useState("pending");
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api(`/api/admin/lucky-draws/redraw-requests${status ? `?status=${status}` : ""}`)
      .then((data) => {
        if (cancelled) return;
        setRequests(data);
        setError("");
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [status, reload]);

  return (
    <section aria-label="Replacement requests">
      <div className={`${styles.seg} ${styles.segFull}`} role="tablist" aria-label="Filter requests" style={{ marginBottom: 12 }}>
        {[["pending", "Waiting"], ["approved", "Approved"], ["declined", "Declined"], ["", "All"]].map(([key, label]) => (
          <button key={key || "all"} type="button" role="tab" aria-selected={status === key} className={`${styles.segButton} ${status === key ? styles.segOn : ""}`} onClick={() => setStatus(key)}>{label}</button>
        ))}
      </div>
      {!canDecide && <p className={styles.hint}>Only a Super Admin can approve or decline a replacement.</p>}
      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      {!requests && !error && <p className={styles.loading}>Loading…</p>}
      {requests && <RedrawRequests requests={requests} canDecide={canDecide} showCampaign onChanged={() => setReload((n) => n + 1)} />}
    </section>
  );
}

function AuditTab() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);

  const loadMore = useCallback(async (before) => {
    setLoading(true);
    try {
      const page = await api(`/api/admin/lucky-draws/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`);
      setRows((r) => (before ? [...r, ...page] : page));
      setDone(page.length < 100);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api("/api/admin/lucky-draws/audit")
      .then((page) => {
        if (cancelled) return;
        setRows(page);
        setDone(page.length < 100);
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section aria-label="Audit log">
      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      <AuditList rows={rows} showCampaign />
      {!done && rows.length > 0 && (
        <button type="button" className={`${styles.secondaryButton} ${styles.listMore}`} disabled={loading} onClick={() => loadMore(rows[rows.length - 1].createdAt)}>
          {loading ? "Loading…" : "Show older"}
        </button>
      )}
    </section>
  );
}

function AdminLuckyDraws() {
  const { account } = useAuthContext();
  const [tab, setTab] = useState("draws");
  const [stats, setStats] = useState(null);
  const canDecide = account?.role === "Super_Admin";

  return (
    <div className={`${styles.container} ${styles.containerCentered}`}>
      <div className={styles.column} style={{ maxWidth: 1100 }}>
        <PageHead title="Lucky Draws" />
        {stats && (
          <dl className={styles.statCards} aria-label="Platform totals">
            {[
              ["Lucky draws", stats.campaigns],
              ["Active", stats.active],
              ["Retailers", stats.retailers],
              ["Entries", stats.entries],
              ["Winners", stats.winners],
              ["Suspended", stats.suspended],
              ["Waiting requests", stats.pendingRedraws],
            ].map(([label, value]) => (
              <div key={label} className={styles.statCard}>
                <dt>{label}</dt>
                <dd>{formatNumber(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className={styles.tabs} role="tablist" aria-label="Lucky draw oversight">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`${styles.tab} ${tab === key ? styles.tabOn : ""}`} onClick={() => setTab(key)}>
              {label}
              {key === "requests" && stats?.pendingRedraws > 0 && <span className={styles.tabCount}>{stats.pendingRedraws}</span>}
            </button>
          ))}
        </div>
        {tab === "draws" && <DrawsTab onStats={setStats} />}
        {tab === "requests" && <RequestsTab canDecide={canDecide} />}
        {tab === "addon" && <AddonTab canEdit={canDecide} />}
        {tab === "audit" && <AuditTab />}
      </div>
    </div>
  );
}

export default function AdminLuckyDrawsPage() {
  return (
    <FlagGate>
      <AdminLuckyDraws />
    </FlagGate>
  );
}
