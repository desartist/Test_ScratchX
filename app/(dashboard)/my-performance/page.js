"use client";

// Sales Executive: how they're doing — leads by stage, conversions, follow-ups and the
// retailers they own. Follow-ups that are overdue are the first thing to act on.
import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Tile, formatNumber, monthLong } from "@/components/network/SdShared";
import { STATUS_COLORS, LEAD_STATUSES } from "@/lib/leadDisplay";
import styles from "@/components/network/adminNetwork.module.css";

async function getPerformance() {
  const res = await fetch("/api/sales-executive/performance", { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export default function MyPerformancePage() {
  const { data: p, error } = useQuery({ queryKey: ["my-performance"], queryFn: getPerformance });
  const maxStage = p ? Math.max(1, ...Object.values(p.leads.byStage)) : 1;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>My Performance</h1>
            <p>Your leads, conversions and follow-ups</p>
          </div>
        </div>
        {error && <div className={styles.error}>{error.message}</div>}
        {!p ? (
          !error && <div className={styles.empty}>Loading…</div>
        ) : (
          <>
            {p.followUps.overdue > 0 && (
              <Link href="/tasks?bucket=overdue" className={styles.error} style={{ textDecoration: "none" }}>
                {p.followUps.overdue} follow-up{p.followUps.overdue === 1 ? " is" : "s are"} overdue. Open your tasks →
              </Link>
            )}
            <div className={styles.tiles}>
              <Tile value={formatNumber(p.leads.open)} label="Open leads" />
              <Tile value={formatNumber(p.leads.won)} label="Won (converted or activated)" />
              <Tile value={p.leads.conversionRate === null ? "—" : `${p.leads.conversionRate}%`} label="Conversion rate" />
              <Tile value={formatNumber(p.leads.meetings)} label="Meetings and demos" />
              <Tile value={formatNumber(p.retailers.total)} label={`Retailers (${formatNumber(p.retailers.paying)} paying)`} />
            </div>
            <div className={styles.grid2}>
              <section className={styles.card}>
                <div className={styles.cardHead}>
                  <h2>{monthLong(p.month)}</h2>
                </div>
                <div className={styles.tiles}>
                  <Tile value={formatNumber(p.thisMonth.newLeads)} label="New leads" />
                  <Tile value={formatNumber(p.thisMonth.converted)} label="Converted" />
                  <Tile value={formatNumber(p.thisMonth.activated)} label="Activated" />
                  <Tile value={p.tasks?.onTimeRate == null ? "—" : `${p.tasks.onTimeRate}%`} label={`Tasks on time (${formatNumber(p.tasks?.done)} done)`} />
                </div>
              </section>
              <section className={styles.card}>
                <div className={styles.cardHead}>
                  <h2>Follow-ups</h2>
                </div>
                <div className={styles.tiles}>
                  <Tile value={formatNumber(p.followUps.overdue)} label="Overdue" />
                  <Tile value={formatNumber(p.followUps.dueToday)} label="Due today" />
                  <Tile value={formatNumber(p.followUps.next7Days)} label="Next 7 days" />
                  <Tile value={formatNumber(p.followUps.noneSet)} label="Open, no date set" />
                </div>
              </section>
            </div>
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Leads by stage</h2>
              </div>
              <div className={styles.pipeline}>
                {LEAD_STATUSES.map((stage) => (
                  <div key={stage} className={styles.pipelineRow}>
                    <span>{stage}</span>
                    <div className={styles.pipelineBar}>
                      <div className={styles.pipelineFill} style={{ width: `${((p.leads.byStage[stage] || 0) / maxStage) * 100}%`, background: STATUS_COLORS[stage] }} />
                    </div>
                    <span className={styles.num} style={{ textAlign: "right" }}>
                      {formatNumber(p.leads.byStage[stage] || 0)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
