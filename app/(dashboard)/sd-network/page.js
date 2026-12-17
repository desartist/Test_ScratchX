"use client";

// Super Distributor: their network — distributors, Sales Executives and territories —
// with the region and appointment at the top. Read-only. Super_Admin can open it for one
// Super Distributor with ?superDistributorId=.
import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { StatusBadge } from "@/components/network/AdminModal";
import { useViewingAs, withAs, ReadOnlyBanner, Tabs, formatNumber, formatDate } from "@/components/network/SdShared";
import {
  useSdDistributorsQuery,
  useSdSalesExecutivesQuery,
  useSdRegionQuery,
  useSdTerritoriesQuery,
} from "@/hooks/queries/useSdNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const TABS = ["distributors", "sales-executives", "territories"];

function NetworkPage() {
  const router = useRouter();
  const as = useViewingAs();
  const initialTab = useSearchParams().get("tab");
  const [tab, setTab] = useState(TABS.includes(initialTab) ? initialTab : "distributors");
  const distributors = useSdDistributorsQuery({}, as);
  const executives = useSdSalesExecutivesQuery({}, as);
  const territories = useSdTerritoriesQuery(as);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Network</h1>
            <p>The distributors, Sales Executives and territories in your region</p>
          </div>
        </div>
        <ReadOnlyBanner as={as} />
        <RegionCard as={as} />

        <Tabs
          label="Network"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "distributors", label: "Distributors", count: distributors.data?.length },
            { id: "sales-executives", label: "Sales Executives", count: executives.data?.length },
            { id: "territories", label: "Territories", count: territories.data?.length },
          ]}
        />

        {tab === "distributors" && <DistributorsTab query={distributors} onOpen={(id) => router.push(withAs(`/sd-network/distributors/${id}`, as))} />}
        {tab === "sales-executives" && <SalesExecutivesTab query={executives} />}
        {tab === "territories" && <TerritoriesTab query={territories} />}
      </div>
    </div>
  );
}

function RegionCard({ as }) {
  const { data } = useSdRegionQuery(as);
  if (!data) return null;
  const { region, appointment } = data;
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>{region ? `${region.name} (${region.code})` : "No region assigned yet"}</h2>
        {appointment && (appointment.start || appointment.end) && (
          <span className={styles.muted}>
            Appointment {formatDate(appointment.start)} – {formatDate(appointment.end)}
          </span>
        )}
      </div>
      {region ? (
        <div className={styles.chips}>
          {region.states.map((s) => (
            <span key={s} className={styles.chip}>
              {s}
            </span>
          ))}
          {region.districts.map((d) => (
            <span key={`${d.state}-${d.name}`} className={styles.chip}>
              {d.name}, {d.state}
            </span>
          ))}
        </div>
      ) : (
        <p className={styles.muted}>ScratchX assigns your region. Contact your ScratchX manager if it&apos;s missing.</p>
      )}
    </section>
  );
}

function QueryState({ query, empty, children }) {
  if (query.error) return <div className={styles.error}>{query.error.message}</div>;
  if (query.isPending) return <div className={styles.empty}>Loading…</div>;
  if (!query.data.length) return <div className={styles.empty}>{empty}</div>;
  return children(query.data);
}

function DistributorsTab({ query, onOpen }) {
  const [q, setQ] = useState("");
  return (
    <section className={styles.card}>
      <div className={styles.toolbar} style={{ marginBottom: 12 }}>
        <div className={styles.search} style={{ position: "relative" }}>
          <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
          <input
            className={styles.input}
            style={{ paddingLeft: 36 }}
            aria-label="Search distributors"
            placeholder="Search distributors"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>
      <QueryState query={query} empty="No distributors in your network yet. ScratchX maps distributors to you.">
        {(rows) => {
          const needle = q.trim().toLowerCase();
          const shown = needle
            ? rows.filter((d) => [d.companyName, d.name, d.email].some((v) => v?.toLowerCase().includes(needle)))
            : rows;
          return (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Distributor</th>
                    <th>Retailers</th>
                    <th>Paying</th>
                    <th>Sales Execs</th>
                    <th>Open leads</th>
                    <th>Territories</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((d) => (
                    <tr key={d._id} className={styles.rowLink} onClick={() => onOpen(d._id)}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{d.companyName || d.name}</div>
                        <div className={styles.muted}>{d.email}</div>
                      </td>
                      <td className={styles.num}>{formatNumber(d.retailerCount)}</td>
                      <td className={styles.num}>{formatNumber(d.payingRetailerCount)}</td>
                      <td className={styles.num}>{formatNumber(d.salesExecutiveCount)}</td>
                      <td className={styles.num}>{formatNumber(d.openLeadCount)}</td>
                      <td className={styles.num}>{formatNumber(d.territoryCount)}</td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!shown.length && <div className={styles.empty}>No distributors match.</div>}
            </div>
          );
        }}
      </QueryState>
    </section>
  );
}

function SalesExecutivesTab({ query }) {
  return (
    <section className={styles.card}>
      <QueryState query={query} empty="No Sales Executives in your network yet.">
        {(rows) => (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Sales Executive</th>
                  <th>Distributor</th>
                  <th>Retailers</th>
                  <th>Leads</th>
                  <th>Demos</th>
                  <th>Converted</th>
                  <th>Overdue follow-ups</th>
                  <th>On time this month</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e._id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{e.name}</div>
                      <div className={styles.muted}>{e.email}</div>
                    </td>
                    <td>{e.distributor?.name}</td>
                    <td className={styles.num}>{formatNumber(e.retailerCount)}</td>
                    <td className={styles.num}>{formatNumber(e.leadCount)}</td>
                    <td className={styles.num}>{formatNumber(e.demoCount)}</td>
                    <td className={styles.num}>
                      {formatNumber(e.convertedCount)}
                      {e.conversionRate !== null && <span className={styles.muted}> ({e.conversionRate}%)</span>}
                    </td>
                    <td className={styles.num} style={e.overdueFollowUps ? { color: "#b91c1c", fontWeight: 700 } : undefined}>
                      {formatNumber(e.overdueFollowUps)}
                    </td>
                    <td className={styles.num}>
                      {e.onTimeRate === null ? <span className={styles.muted}>—</span> : `${e.onTimeRate}%`}
                      {e.tasksDone ? <span className={styles.muted}> ({formatNumber(e.tasksDone)} done)</span> : null}
                    </td>
                    <td>
                      <StatusBadge status={e.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}

function TerritoriesTab({ query }) {
  return (
    <section className={styles.card}>
      <QueryState query={query} empty="No territories in your region yet.">
        {(rows) => (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Territory</th>
                  <th>Cities</th>
                  <th>Pincodes</th>
                  <th>Distributor</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t._id}>
                    <td style={{ fontWeight: 600 }}>{t.name}</td>
                    <td>{t.cities.map((c) => c.name).join(", ") || "—"}</td>
                    <td className={styles.num}>{t.pincodes.length ? formatNumber(t.pincodes.length) : "—"}</td>
                    <td>{t.distributor?.name || <span className={styles.muted}>Unassigned</span>}</td>
                    <td>
                      <StatusBadge status={t.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}

export default function SuperDistributorNetworkPage() {
  return (
    <Suspense>
      <NetworkPage />
    </Suspense>
  );
}
