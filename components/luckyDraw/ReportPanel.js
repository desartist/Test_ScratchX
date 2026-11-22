"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Download } from "lucide-react";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { VERIFICATION_LABEL, WORKFLOW_LABEL } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

const dayLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

/** One labelled bar per row, scaled to the largest value. */
function Bars({ rows, label }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className={styles.barList} aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <span className={styles.barLabel}>{r.label}</span>
          <span className={styles.barTrack} aria-hidden="true"><span style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className={styles.barValue}>{formatNumber(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The Reports tab: how many entered, where, when and how, and where the winners' follow-up is. */
export default function ReportPanel({ campaignId, refreshKey = 0 }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api(`/api/lucky-draws/campaigns/${campaignId}/report`)
      .then((data) => !cancelled && setReport(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [campaignId, refreshKey]);

  if (error) return <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>;
  if (!report) return <p className={styles.muted}>Loading…</p>;

  const { totals } = report;
  const cards = [
    ["Entries", formatNumber(totals.entries)],
    ["Customers", formatNumber(totals.customers)],
    ["Eligible", formatNumber(totals.eligible)],
    ["Disqualified", formatNumber(totals.disqualified)],
    ["Mobile verified", pct(totals.mobileVerified, totals.entries)],
    ["Offers opt-in", pct(totals.marketingOptIn, totals.entries)],
    ["Gave email", pct(totals.withEmail, totals.entries)],
    ["Winners", formatNumber(totals.winners)],
  ];

  return (
    <div className={styles.stack}>
      <div className={styles.listHead}>
        <h2 className={styles.listTitle}>Report</h2>
        <a className={`${styles.secondaryButton} ${styles.smallButton}`} href={`/api/lucky-draws/campaigns/${campaignId}/entries/export`} download>
          <Download size={14} aria-hidden="true" />Export all entries
        </a>
      </div>
      <dl className={`${styles.statCards} ${styles.statCardsWide}`}>
        {cards.map(([label, value]) => (
          <div key={label} className={styles.statCard}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {totals.entries === 0 ? (
        <p className={styles.muted}>No entries yet, so there is nothing more to show.</p>
      ) : (
        <>
          <section className={styles.summaryCard} aria-label="Entries by store">
            <h3 className={styles.listTitle}>Entries by store</h3>
            <Bars label="Entries by store" rows={report.byStore.map((r) => ({ key: r.storeId, label: r.storeName, value: r.entries }))} />
          </section>
          <section className={styles.summaryCard} aria-label="Entries by day">
            <h3 className={styles.listTitle}>Entries by day</h3>
            <Bars label="Entries by day (IST)" rows={report.byDay.map((r) => ({ key: r.day, label: dayLabel.format(new Date(`${r.day}T00:00:00Z`)), value: r.entries }))} />
          </section>
          <section className={styles.summaryCard} aria-label="How customers were checked">
            <h3 className={styles.listTitle}>How customers were checked</h3>
            <Bars
              label="Entries by verification"
              rows={Object.entries(report.byVerification).map(([key, value]) => ({ key, label: VERIFICATION_LABEL[key] || key, value }))}
            />
          </section>
        </>
      )}

      {totals.winners > 0 && (
        <section className={styles.summaryCard} aria-label="Winner follow-up">
          <h3 className={styles.listTitle}>Winner follow-up</h3>
          <Bars label="Winners by status" rows={Object.entries(report.winnersByStatus).map(([key, value]) => ({ key, label: WORKFLOW_LABEL[key] || key, value }))} />
        </section>
      )}
    </div>
  );
}
