"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Search, ShieldAlert } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import FlagGate from "@/components/luckyDraw/FlagGate";
import PageHead from "@/components/luckyDraw/PageHead";
import Sheet from "@/components/luckyDraw/Sheet";
import AuditList from "@/components/luckyDraw/admin/AuditList";
import RedrawRequests from "@/components/luckyDraw/admin/RedrawRequests";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_LABEL, ENTRY_STATUS_LABEL, VERIFICATION_LABEL, WORKFLOW_LABEL, drawStage, formatDay, formatDayTime, prizeLevelLabel } from "@/lib/luckyDraw/display";
import styles from "../../lucky-draws/luckyDraws.module.css";

const TABS = [
  ["entries", "Entries"],
  ["winners", "Winners"],
  ["draws", "Draw audit"],
  ["requests", "Replacement requests"],
  ["audit", "Audit log"],
];
const PAGE_SIZE = 25;

/** Suspend (reason required) or lift a suspension. */
function SuspendSheet({ campaign, onClose, onDone }) {
  const lifting = campaign.status === "suspended";
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!lifting && !reason.trim()) {
      setError("Say why; the retailer sees it.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await api(`/api/admin/lucky-draws/${campaign._id}/${lifting ? "unsuspend" : "suspend"}`, { method: "POST", body: { reason: reason.trim() } });
      onDone(result?.heldPaused ? "Suspension lifted. The draw is paused, because the retailer has another active Lucky Draw." : lifting ? "Suspension lifted." : "Lucky draw suspended.");
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Sheet
      isOpen
      title={lifting ? "Lift the suspension?" : "Suspend this lucky draw?"}
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={lifting ? styles.primaryButton : styles.dangerButton} onClick={save} disabled={saving}>{saving ? "Saving…" : lifting ? "Lift suspension" : "Suspend"}</button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted} style={{ margin: 0 }}>
          {lifting
            ? `The draw goes back to ${campaign.suspendedFromStatus || "paused"}.${campaign.suspendedFromStatus === "active" ? " If the retailer has another active draw by now, it comes back paused." : ""}`
            : "Customers can’t enter and the retailer can’t run, edit or cancel the draw until the suspension is lifted."}
        </p>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="ld-suspend-reason">
            Reason {lifting ? <span className={styles.labelHint}>(optional)</span> : <span className={styles.required} aria-hidden="true">*</span>}
          </label>
          <input id="ld-suspend-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </div>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      </div>
    </Sheet>
  );
}

function EntriesTab({ campaignId, canEdit }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", status: "", suspicious: false, page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [changing, setChanging] = useState(null);
  const [reason, setReason] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery((q) => (q.q === search.trim() ? q : { ...q, q: search.trim(), page: 1 })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ page: String(query.page), limit: String(PAGE_SIZE) });
    if (query.q) params.set("q", query.q);
    if (query.status) params.set("status", query.status);
    if (query.suspicious) params.set("suspicious", "1");
    api(`/api/admin/lucky-draws/${campaignId}/entries?${params}`)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError("");
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [campaignId, query, reload]);

  async function saveStatus() {
    const disqualify = changing.status !== "disqualified";
    if (disqualify && !reason.trim()) {
      setSaveError("Give a reason.");
      return;
    }
    try {
      await api(`/api/admin/lucky-draws/${campaignId}/entries/${changing._id}`, { method: "PATCH", body: { status: disqualify ? "disqualified" : "eligible", reason: reason.trim() } });
      setChanging(null);
      setReason("");
      setReload((n) => n + 1);
    } catch (err) {
      setSaveError(err.message);
    }
  }

  return (
    <section aria-label="Entries">
      {data && (data.suspiciousGroups.sharedNetworks > 0 || data.suspiciousGroups.sharedEmails > 0) && (
        <div className={styles.warn}>
          <ShieldAlert size={18} aria-hidden="true" />
          <span>
            {data.suspiciousGroups.sharedNetworks} network{data.suspiciousGroups.sharedNetworks === 1 ? "" : "s"} with 3+ entries and {data.suspiciousGroups.sharedEmails} email{data.suspiciousGroups.sharedEmails === 1 ? "" : "s"} used with several mobile numbers.
          </span>
        </div>
      )}
      <div className={styles.filterBar} style={{ marginTop: 12 }}>
        <label className={styles.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input type="search" className={styles.input} placeholder="Name, mobile ending, email or entry ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search entries" />
        </label>
        <select className={styles.input} value={query.status} onChange={(e) => setQuery((q) => ({ ...q, status: e.target.value, page: 1 }))} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(ENTRY_STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label className={styles.plainCheck}>
          <input type="checkbox" checked={query.suspicious} onChange={(e) => setQuery((q) => ({ ...q, suspicious: e.target.checked, page: 1 }))} />
          <span>Suspicious only</span>
        </label>
      </div>
      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
      {!data && !error && <p className={styles.loading}>Loading…</p>}
      {data && data.entries.length === 0 && <p className={styles.muted}>No entries match.</p>}
      {data && data.entries.length > 0 && (
        <div className={`${styles.tableWrap} ${styles.tableCard}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Entry ID</th>
                <th scope="col">Customer</th>
                <th scope="col">Store</th>
                <th scope="col">Registered</th>
                <th scope="col">Status</th>
                <th scope="col">Flags</th>
                {canEdit && <th scope="col"><span className={styles.srOnly}>Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e._id}>
                  <td><span className={styles.mono}>{e.entryCode || `#${e.entryNumber}`}</span></td>
                  <td><strong>{e.customerName}</strong><span className={styles.cellSub}>{[e.customerPhone, e.customerEmail].filter(Boolean).join(" · ")}</span></td>
                  <td>{e.storeName}<span className={styles.cellSub}>{VERIFICATION_LABEL[e.verificationMode] || e.source}</span></td>
                  <td>{formatDayTime(e.createdAt)}</td>
                  <td>
                    <span className={`${styles.pill} ${styles[`pill_${e.status}`]}`}>{ENTRY_STATUS_LABEL[e.status] || e.status}</span>
                    {e.statusReason && <span className={styles.cellSub}>{e.statusReason}</span>}
                  </td>
                  <td>{e.flags.length ? e.flags.map((f) => <span key={f} className={styles.cellSub}>⚠ {f}</span>) : "—"}</td>
                  {canEdit && (
                    <td>
                      {["eligible", "disqualified"].includes(e.status) && (
                        <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} onClick={() => { setChanging(e); setReason(""); setSaveError(""); }}>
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
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}><ChevronLeft size={14} aria-hidden="true" />Previous</button>
          <span>Page {data.page} of {data.pages} · {formatNumber(data.total)} entries</span>
          <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>Next<ChevronRight size={14} aria-hidden="true" /></button>
        </nav>
      )}
      {changing && (
        <Sheet
          isOpen
          title={changing.status === "disqualified" ? "Reinstate this entry?" : "Disqualify this entry?"}
          onClose={() => setChanging(null)}
          footer={
            <div className={styles.actions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setChanging(null)}>Cancel</button>
              <button type="button" className={changing.status === "disqualified" ? styles.primaryButton : styles.dangerButton} onClick={saveStatus}>{changing.status === "disqualified" ? "Reinstate" : "Disqualify"}</button>
            </div>
          }
        >
          <div className={styles.form}>
            <p className={styles.muted} style={{ margin: 0 }}><strong>{changing.customerName}</strong> · {changing.entryCode || `#${changing.entryNumber}`}. Recorded in the audit log.</p>
            {changing.status !== "disqualified" && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ld-admin-entry-reason">Reason<span className={styles.required} aria-hidden="true">*</span></label>
                <input id="ld-admin-entry-reason" className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              </div>
            )}
            {saveError && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{saveError}</p>}
          </div>
        </Sheet>
      )}
    </section>
  );
}

function DrawAudit({ draws }) {
  if (!draws.length) return <p className={styles.muted}>The draw hasn&rsquo;t been set up yet.</p>;
  return (
    <div className={styles.stack}>
      {draws.map((d) => (
        <section key={d._id} className={styles.summaryCard} aria-label="Draw">
          <div className={styles.listHead}>
            <h3 className={styles.listTitle}>Draw · {d.status}</h3>
            <span className={styles.listCount}>{d.executedAt ? `Ran ${formatDateTime(d.executedAt)}` : `Planned ${formatDateTime(d.drawDate)}`}</span>
          </div>
          <dl className={styles.factGrid} style={{ borderTop: 0, paddingTop: 0 }}>
            <div><dt>How</dt><dd>{d.triggeredBy?.source === "picked" ? "Picked in the shop" : d.triggeredBy?.source ? "Random draw" : "—"}</dd></div>
            <div><dt>Algorithm</dt><dd>{d.audit?.algorithmVersion || (d.executedAt ? "before audit records" : "—")}</dd></div>
            <div><dt>Eligible entries</dt><dd>{formatNumber(d.audit?.eligibleEntryCount ?? d.entryCount ?? 0)}</dd></div>
            <div><dt>Winners</dt><dd>{formatNumber(d.audit?.selectedWinnerCount ?? d.winnerCount ?? 0)}</dd></div>
          </dl>
          {d.audit?.entriesDigest && <p className={styles.hint} style={{ margin: 0 }}>Entries digest (SHA-256): <span className={styles.mono}>{d.audit.entriesDigest}</span></p>}
          {d.audit?.prizeAllocation?.length > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th scope="col">Prize</th><th scope="col">Winners planned</th><th scope="col">Given</th></tr></thead>
                <tbody>
                  {d.audit.prizeAllocation.map((p) => (
                    <tr key={p.rank}><td>{prizeLevelLabel(p.rank)}: {p.prizeDescription}</td><td>{p.quantity}</td><td>{p.awarded}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function AdminLuckyDrawDetail() {
  const { id } = useParams();
  const { account } = useAuthContext();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("entries");
  const [suspending, setSuspending] = useState(false);
  const isSuper = account?.role === "Super_Admin";
  const canEdit = isSuper || (account?.role === "Admin" && account?.profile?.adminRole === "Operations");

  const load = useCallback(async () => {
    try {
      setDetail(await api(`/api/admin/lucky-draws/${id}`));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    api(`/api/admin/lucky-draws/${id}`)
      .then((data) => !cancelled && setDetail(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (!detail) {
    return (
      <div className={`${styles.container} ${styles.containerCentered}`}>
        <div className={styles.column}>
          <PageHead title="Lucky draw" back={{ href: "/admin-lucky-draws", label: "Back" }} />
          {error ? <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p> : <p className={styles.loading}>Loading…</p>}
        </div>
      </div>
    );
  }

  const { campaign, draws, winners, redrawRequests, audit } = detail;
  const stage = drawStage(campaign);
  const canSuspend = canEdit && ["draft", "active", "paused", "suspended"].includes(campaign.status);
  const pending = redrawRequests.filter((r) => r.status === "pending").length;

  return (
    <div className={`${styles.container} ${styles.containerCentered}`}>
      <div className={styles.column} style={{ maxWidth: 1100 }}>
        <PageHead
          title={campaign.name}
          back={{ href: "/admin-lucky-draws", label: "Back" }}
          aside={canSuspend && (
            <button type="button" className={campaign.status === "suspended" ? styles.primaryButton : styles.dangerButton} onClick={() => setSuspending(true)}>
              {campaign.status === "suspended" ? "Lift suspension" : "Suspend"}
            </button>
          )}
        >
          <span className={`${styles.pill} ${styles[`pill_${stage.tone}`]}`}>{stage.label}</span>
          <span className={styles.typeChip}>{DRAW_TYPE_LABEL[campaign.drawType]}</span>
        </PageHead>
        {notice && <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span>{notice}</span></div>}
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        {campaign.status === "suspended" && (
          <p className={styles.notice} role="status"><AlertTriangle size={16} aria-hidden="true" /><span><strong>Suspended {formatDayTime(campaign.suspendedAt)}.</strong> {campaign.suspendReason}</span></p>
        )}

        <section className={styles.summaryCard} aria-label="Details">
          <dl className={styles.factGrid} style={{ borderTop: 0, paddingTop: 0 }}>
            <div><dt>Retailer</dt><dd>{campaign.merchantName}</dd></div>
            <div><dt>Entries</dt><dd>{formatNumber(campaign.entryCount)}</dd></div>
            <div><dt>Period</dt><dd>{formatDay(campaign.startDate)} – {formatDay(campaign.endDate)}</dd></div>
            <div><dt>Draw date</dt><dd>{formatDayTime(campaign.revealDate || campaign.endDate)}</dd></div>
            <div><dt>Entry rule</dt><dd>{campaign.entryRule === "one_per_bill" ? "One per bill" : "One per customer"}</dd></div>
            <div><dt>Stores</dt><dd>{campaign.assignedStores.map((s) => s.storeName).join(", ")}</dd></div>
          </dl>
        </section>

        <div className={styles.tabs} role="tablist" aria-label="Lucky draw sections">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`${styles.tab} ${tab === key ? styles.tabOn : ""}`} onClick={() => setTab(key)}>
              {label}
              {key === "requests" && pending > 0 && <span className={styles.tabCount}>{pending}</span>}
            </button>
          ))}
        </div>

        {tab === "entries" && <EntriesTab campaignId={id} canEdit={canEdit && !["ended", "cancelled"].includes(campaign.status) && !draws.some((d) => d.executedAt)} />}
        {tab === "winners" &&
          (winners.length === 0 ? (
            <p className={styles.muted}>No winners yet.</p>
          ) : (
            <ul className={styles.rowList}>
              {winners.map((w) => (
                <li key={w._id} className={`${styles.row} ${styles.rowNoIcon}`}>
                  <span className={styles.rowMain}>
                    <strong>{w.customerName}</strong>
                    <span>{prizeLevelLabel(w.rank)} · {w.prizeDescription}</span>
                    <span><span className={styles.mono}>{w.entryCode || "—"}</span> · {w.storeName || "—"} · {w.customerPhone}</span>
                  </span>
                  <span className={styles.rowSide}>
                    {w.supersededAt ? <span className={`${styles.pill} ${styles.pill_non_winner}`}>Replaced</span> : <span className={`${styles.pill} ${styles[`pill_${w.workflowStatus}`]}`}>{w.hiddenUntilReveal ? "Not revealed yet" : WORKFLOW_LABEL[w.workflowStatus]}</span>}
                    {w.replacesWinnerId && <span>Replacement winner</span>}
                  </span>
                </li>
              ))}
            </ul>
          ))}
        {tab === "draws" && <DrawAudit draws={draws} />}
        {tab === "requests" && (
          <>
            {!isSuper && <p className={styles.hint}>Only a Super Admin can approve or decline a replacement.</p>}
            <RedrawRequests requests={redrawRequests} canDecide={isSuper} onChanged={load} />
          </>
        )}
        {tab === "audit" && <AuditList rows={audit} />}
      </div>
      {suspending && (
        <SuspendSheet
          campaign={campaign}
          onClose={() => setSuspending(false)}
          onDone={async (message) => {
            setSuspending(false);
            setNotice(message);
            await load();
          }}
        />
      )}
    </div>
  );
}

export default function AdminLuckyDrawDetailPage() {
  return (
    <FlagGate>
      <AdminLuckyDrawDetail />
    </FlagGate>
  );
}
