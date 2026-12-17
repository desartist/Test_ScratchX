"use client";

// Super Distributor: every Instant Win campaign and Lucky Draw in their network
// (docs/super-distributor.md, P1 step 5). Read-only, counts only — no shopper data.
// Tabs: Active · Upcoming · Paused · Completed. A campaign can be paused or resumed only
// through a request to ScratchX ("Request pause" / "Request resume").
import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { useViewingAs, ReadOnlyBanner, Tabs, formatNumber, formatDate } from "@/components/network/SdShared";
import { useSdCampaignsQuery, useSdDistributorsQuery } from "@/hooks/queries/useSdNetworkQuery";
import NewRequestModal from "@/components/approvals/NewRequestModal";
import styles from "@/components/network/adminNetwork.module.css";

const TABS = ["active", "upcoming", "paused", "completed"];
const PAGE_SIZE = 25;
const KIND_LABELS = { instant_win: "Instant Win", lucky_draw: "Lucky Draw" };
const DRAW_TYPES = { physical: "In store", live_online: "Live online", digital: "Digital" };
const EMPTY = {
  active: "No campaigns are live right now.",
  upcoming: "Nothing is scheduled to start.",
  paused: "No campaigns are paused.",
  completed: "No campaigns have finished yet.",
};

function pct(part, whole) {
  return whole ? `${Math.round((part / whole) * 100)}%` : "—";
}

function Progress({ c }) {
  if (c.kind === "instant_win") {
    return (
      <>
        <div className={styles.num}>
          {formatNumber(c.scans)} scans · {formatNumber(c.redeemed)} redeemed
        </div>
        <div className={styles.muted}>
          {formatNumber(c.used)} of {formatNumber(c.allocated)} scratches used ({pct(c.used, c.allocated)})
        </div>
      </>
    );
  }
  return (
    <>
      <div className={styles.num}>
        {formatNumber(c.entries)} entries{c.entryTarget ? ` of ${formatNumber(c.entryTarget)} (${pct(c.entries, c.entryTarget)})` : ""}
      </div>
      <div className={styles.muted}>
        {formatNumber(c.eligible)} eligible · {formatNumber(c.winners)} winners · {formatNumber(c.redeemed)} redeemed
      </div>
    </>
  );
}

function CampaignsPage() {
  const as = useViewingAs();
  const search = useSearchParams();
  const [tab, setTab] = useState(TABS.includes(search.get("tab")) ? search.get("tab") : "active");
  const [kind, setKind] = useState("all");
  const [distributorId, setDistributorId] = useState(search.get("distributorId") || "");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [requestFor, setRequestFor] = useState(null);

  const { data, isPending, error, isFetching } = useSdCampaignsQuery({ tab, kind, distributorId, q: q.trim(), page, limit: PAGE_SIZE }, as);
  const distributors = useSdDistributorsQuery({}, as);
  const reset = (fn) => (value) => {
    fn(value);
    setPage(1);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const canRequest = !as && (tab === "active" || tab === "paused");

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Campaigns</h1>
            <p>Instant Win campaigns and Lucky Draws across your network. Counts only; customer details are never shown.</p>
          </div>
        </div>
        <ReadOnlyBanner as={as} />

        <Tabs
          label="Campaigns"
          active={tab}
          onChange={reset(setTab)}
          tabs={[
            { id: "active", label: "Active", count: data?.counts.active },
            { id: "upcoming", label: "Upcoming", count: data?.counts.upcoming },
            { id: "paused", label: "Paused", count: data?.counts.paused },
            { id: "completed", label: "Completed", count: data?.counts.completed },
          ]}
        />
        {tab === "active" && data?.endingSoon > 0 && (
          <p className={styles.muted} style={{ margin: "0 0 12px" }}>
            <strong style={{ color: "#b91c1c" }}>{data.endingSoon}</strong> end{data.endingSoon === 1 ? "s" : ""} within 7 days.
          </p>
        )}

        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <div className={styles.search} style={{ position: "relative" }}>
              <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
              <input
                className={styles.input}
                style={{ paddingLeft: 36 }}
                aria-label="Search campaigns"
                placeholder="Search campaign or retailer"
                value={q}
                onChange={(e) => reset(setQ)(e.target.value)}
              />
            </div>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Type" value={kind} onChange={(e) => reset(setKind)(e.target.value)}>
              <option value="all">Instant Win and Lucky Draw</option>
              <option value="instant_win">Instant Win only</option>
              <option value="lucky_draw">Lucky Draw only</option>
            </select>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Distributor" value={distributorId} onChange={(e) => reset(setDistributorId)(e.target.value)}>
              <option value="">All distributors</option>
              {(distributors.data || []).map((d) => (
                <option key={d._id} value={d._id}>
                  {d.companyName || d.name}
                </option>
              ))}
            </select>
          </div>

          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.campaigns.length ? (
            <div className={styles.empty}>{q || distributorId || kind !== "all" ? "No campaigns match." : EMPTY[tab]}</div>
          ) : (
            <>
              <div className={styles.tableWrap} style={{ opacity: isFetching ? 0.6 : 1 }}>
                <table className={styles.table} style={{ minWidth: 820 }}>
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Retailer</th>
                      <th>{tab === "upcoming" ? "Starts" : "Runs"}</th>
                      <th>Progress</th>
                      {canRequest && <th aria-label="Actions" />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.campaigns.map((c) => (
                      <tr key={`${c.kind}-${c._id}`}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{c.name}</div>
                          <div className={styles.muted}>
                            {KIND_LABELS[c.kind]}
                            {c.drawType ? ` · ${DRAW_TYPES[c.drawType] || c.drawType}` : ""}
                            {c.status === "suspended" ? " · suspended by ScratchX" : ""}
                          </div>
                          {c.noScans && <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }}>{c.kind === "lucky_draw" ? "No entries yet" : "No scans yet"}</div>}
                        </td>
                        <td>
                          <div>{c.retailer.name}</div>
                          <div className={styles.muted}>{c.distributor?.name || "—"}</div>
                        </td>
                        <td>
                          {tab === "upcoming" ? (
                            <div>{formatDate(c.startDate)}</div>
                          ) : (
                            <div>
                              {formatDate(c.startDate)} – {formatDate(c.endDate)}
                            </div>
                          )}
                          {c.kind === "lucky_draw" && <div className={styles.muted}>Draw {formatDate(c.drawDate)}</div>}
                          {c.endingSoon && <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }}>Ends soon</div>}
                        </td>
                        <td>
                          <Progress c={c} />
                        </td>
                        {canRequest && (
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            {c.status === "active" || c.status === "paused" ? (
                              <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setRequestFor(c)}>
                                {c.status === "active" ? "Request pause" : "Request resume"}
                              </button>
                            ) : null}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pager}>
                <span>
                  {formatNumber((data.page - 1) * data.limit + 1)}–{formatNumber(Math.min(data.page * data.limit, data.total))} of {formatNumber(data.total)}
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className={styles.secondaryButton} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Previous
                  </button>
                  <button type="button" className={styles.secondaryButton} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
      {requestFor && (
        <NewRequestModal
          onClose={() => setRequestFor(null)}
          onCreated={() => setRequestFor(null)}
          types={[requestFor.status === "active" ? "CAMPAIGN_PAUSE" : "CAMPAIGN_RESUME"]}
          initial={{ type: requestFor.status === "active" ? "CAMPAIGN_PAUSE" : "CAMPAIGN_RESUME", payload: { campaignKind: requestFor.kind, campaignId: String(requestFor._id) } }}
          locked={{ campaignId: `${requestFor.name} (${requestFor.retailer.name})` }}
        />
      )}
    </div>
  );
}

export default function SuperDistributorCampaignsPage() {
  return (
    <Suspense>
      <CampaignsPage />
    </Suspense>
  );
}
