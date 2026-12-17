"use client";

// Super_Admin: the whole Super Distributor network at a glance, with the same numbers as
// each Super Distributor's own dashboard. "Open" shows that dashboard read-only.
import React, { useState } from "react";
import Link from "next/link";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { StatusBadge } from "@/components/network/AdminModal";
import { PeriodPicker, Tile, formatINR, formatGrowth, formatNumber, scoreTone } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

async function getNetwork(period) {
  const res = await fetch(`/api/admin/network?period=${period}`, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

const pctText = (v) => (v === null || v === undefined ? "—" : `${v}%`);

export default function AdminNetworkPage() {
  const [period, setPeriod] = useState("this_month");
  const { data, error } = useQuery({ queryKey: ["admin-network", "overview", period], queryFn: () => getNetwork(period), placeholderData: keepPreviousData });

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Network overview</h1>
            <p>Every Super Distributor and how their region is doing</p>
          </div>
          <PeriodPicker value={period} onChange={setPeriod} />
        </div>
        {error && <div className={styles.error}>{error.message}</div>}
        {!data ? (
          <div className={styles.empty}>Loading…</div>
        ) : (
          <>
            <div className={styles.tiles}>
              <Tile value={formatINR(data.totals.mrr)} label="Network MRR" />
              <Tile value={formatNumber(data.totals.superDistributors)} label="Super Distributors" />
              <Tile value={`${formatNumber(data.totals.activeDistributors)} / ${formatNumber(data.totals.distributors)}`} label="Active distributors" />
              <Tile value={formatNumber(data.totals.payingRetailers)} label="Paying retailers" />
            </div>
            <section className={styles.card}>
              {!data.superDistributors.length ? (
                <div className={styles.empty}>
                  No Super Distributors yet. <Link href="/admin-super-distributors">Add one</Link>.
                </div>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Super Distributor</th>
                        <th>Score</th>
                        <th>MRR</th>
                        <th>Active distributors</th>
                        <th>Paying retailers</th>
                        <th>Activation</th>
                        <th>Renewal</th>
                        <th>Requests</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.superDistributors.map((s) => (
                        <tr key={s._id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{s.name}</div>
                            <div className={styles.muted}>
                              {s.region || "No region"} · <StatusBadge status={s.status} />
                            </div>
                          </td>
                          <td className={styles.num} style={{ fontWeight: 700, color: scoreTone(s.score) }}>
                            {s.score ?? "—"}
                          </td>
                          <td className={styles.num}>
                            {formatINR(s.mrr.value)}
                            {formatGrowth(s.mrr.growth) && <div className={styles.muted}>{formatGrowth(s.mrr.growth)}</div>}
                          </td>
                          <td className={styles.num}>
                            {s.distributors.active} / {s.distributors.total}
                          </td>
                          <td className={styles.num}>
                            {formatNumber(s.payingRetailers.total)}
                            <div className={styles.muted}>+{formatNumber(s.payingRetailers.newInPeriod)}</div>
                          </td>
                          <td className={styles.num}>{pctText(s.activation.rate)}</td>
                          <td className={styles.num}>{pctText(s.renewal.rate)}</td>
                          <td className={styles.num}>{formatNumber(s.attention.pendingApprovals)}</td>
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            <Link href={`/sd-overview?superDistributorId=${s._id}`} className={styles.secondaryButton}>
                              Open
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
