"use client";

// Sales Executive: the retailers their Distributor assigned to them, with plan, renewal date
// and campaign counts. Contacts are masked here, as on the network screens.
import React, { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { StatusBadge } from "@/components/network/AdminModal";
import { Tabs, formatDate, formatNumber } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

async function getRetailers(params) {
  const res = await fetch(`/api/sales-executive/retailers?${new URLSearchParams(params)}`, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export default function MyRetailersPage() {
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const params = { tab, q: q.trim(), limit: "100" };
  const { data, error, isPending } = useQuery({ queryKey: ["my-retailers", params], queryFn: () => getRetailers(params), placeholderData: keepPreviousData });

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>My Retailers</h1>
            <p>The retailers you look after</p>
          </div>
        </div>
        <Tabs
          label="Retailers"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "all", label: "All", count: data?.counts.all },
            { id: "awaiting_first_campaign", label: "Awaiting first campaign", count: data?.counts.awaiting_first_campaign },
            { id: "renewals", label: "Renewals due", count: data?.counts.renewals },
            { id: "at_risk", label: "At risk", count: data?.counts.at_risk },
            { id: "expired", label: "Expired", count: data?.counts.expired },
          ]}
        />
        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <div className={styles.search} style={{ position: "relative" }}>
              <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
              <input className={styles.input} style={{ paddingLeft: 36 }} aria-label="Search retailers" placeholder="Search shop name or city" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.retailers.length ? (
            <div className={styles.empty}>{tab === "all" && !q ? "No retailers are assigned to you yet. Your distributor assigns them." : "No retailers here."}</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Retailer</th>
                    <th>Contact</th>
                    <th>Plan</th>
                    <th>Valid until</th>
                    <th>Campaigns</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.retailers.map((r) => (
                    <tr key={r._id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.businessName}</div>
                        <div className={styles.muted}>{r.city || "—"}</div>
                      </td>
                      <td>
                        <div>{r.ownerName}</div>
                        <div className={styles.muted}>{r.phone}</div>
                      </td>
                      <td>{r.plan ? `${r.plan}${r.paying ? "" : ` · ${r.subscriptionStatus}`}` : <span className={styles.muted}>No plan</span>}</td>
                      <td>
                        {formatDate(r.validUntil)}
                        {r.renewal?.group && (
                          <div style={{ color: r.renewal.daysLeft > 7 ? "#a16207" : "#b91c1c", fontSize: 12, fontWeight: 600 }}>
                            {r.renewal.daysLeft > 0 ? `in ${r.renewal.daysLeft} days` : r.renewal.group === "grace" ? "ended · in grace" : "lapsed"}
                          </div>
                        )}
                        {r.atRisk && <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }}>No customers lately</div>}
                      </td>
                      <td className={styles.num}>
                        {formatNumber(r.campaigns.instantWinActive)} live · {formatNumber(r.campaigns.luckyDraws)} Lucky Draw
                      </td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
