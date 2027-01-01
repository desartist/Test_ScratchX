"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Mail, Megaphone, ShieldCheck, Trophy, UserCheck, Users, XCircle } from "lucide-react";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { VERIFICATION_LABEL, WORKFLOW_LABEL } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import p from "./panels.module.css";

const dayLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

/** One row per item: label and count (with its share) above a bar scaled to the largest value. */
function Bars({ rows, label }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = rows.reduce((t, r) => t + r.value, 0);
  return (
    <ul className={p.bars} aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <span className={p.barTop}>
            <span>{r.label}</span>
            <strong>{formatNumber(r.value)}<small>{pct(r.value, sum)}</small></strong>
          </span>
          <span className={p.track} aria-hidden="true"><span style={{ width: `${(r.value / max) * 100}%` }} /></span>
        </li>
      ))}
    </ul>
  );
}

/** The Reports tab: how many entered, where, when and how, and where the winners' follow-up is. */
export default function ReportPanel({ campaignId, refreshKey = 0, cardClassName = "" }) {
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

  // Each block is its own card: the page's card style when given, else the summary card.
  const card = cardClassName || styles.summaryCard;
  if (error) return <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>;
  if (!report) return <section className={card}><p className={styles.muted} style={{ margin: 0 }}>Loading report…</p></section>;

  const { totals } = report;
  const tiles = [
    { icon: Users, label: "Entries", value: formatNumber(totals.entries) },
    { icon: UserCheck, label: "Customers", value: formatNumber(totals.customers) },
    { icon: CheckCircle2, label: "Eligible", value: formatNumber(totals.eligible) },
    { icon: XCircle, label: "Disqualified", value: formatNumber(totals.disqualified) },
    { icon: ShieldCheck, label: "Verified", value: pct(totals.mobileVerified, totals.entries) },
    { icon: Megaphone, label: "Offers opt-in", value: pct(totals.marketingOptIn, totals.entries) },
    { icon: Mail, label: "Gave email", value: pct(totals.withEmail, totals.entries) },
    { icon: Trophy, label: "Winners", value: formatNumber(totals.winners) },
  ];
  const charts = [
    totals.entries > 0 && { key: "store", title: "Entries by store", rows: report.byStore.map((r) => ({ key: r.storeId, label: r.storeName, value: r.entries })) },
    totals.entries > 0 && { key: "day", title: "Entries by day", rows: report.byDay.map((r) => ({ key: r.day, label: dayLabel.format(new Date(`${r.day}T00:00:00Z`)), value: r.entries })) },
    totals.entries > 0 && { key: "check", title: "How customers were checked", rows: Object.entries(report.byVerification).map(([key, value]) => ({ key, label: VERIFICATION_LABEL[key] || key, value })) },
    totals.winners > 0 && { key: "winners", title: "Winner follow-up", rows: Object.entries(report.winnersByStatus).map(([key, value]) => ({ key, label: WORKFLOW_LABEL[key] || key, value })) },
  ].filter(Boolean);

  return (
    <div className={styles.stack}>
      <section className={card} aria-label="Report totals">
        <div className={styles.listHead}>
          <h2 className={styles.listTitle}>Report</h2>
          <a className={`${styles.secondaryButton} ${styles.smallButton}`} href={`/api/lucky-draws/campaigns/${campaignId}/entries/export`} download>
            <Download size={14} aria-hidden="true" />Export all entries
          </a>
        </div>
        <div className={p.tiles}>
          {tiles.map(({ icon: Icon, label, value }) => (
            <div key={label} className={p.tile}>
              <span className={p.tileIcon}><Icon size={18} aria-hidden="true" /></span>
              <span className={p.tileText}><strong>{value}</strong><span>{label}</span></span>
            </div>
          ))}
        </div>
      </section>

      {totals.entries === 0 && <section className={card}><p className={styles.emptyNote}>No entries yet, so there is nothing more to show.</p></section>}

      {charts.length > 0 && (
        <div className={p.charts}>
          {charts.map((c) => (
            <section key={c.key} className={card} aria-label={c.title}>
              <h3 className={p.chartTitle}>{c.title}</h3>
              <Bars label={c.title} rows={c.rows} />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
