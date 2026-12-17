"use client";

// Small pieces shared by the Super Distributor screens.
import React from "react";
import { useSearchParams } from "next/navigation";
import { Eye } from "lucide-react";
import styles from "./adminNetwork.module.css";

/** The Super Distributor a Super_Admin is viewing read-only, from ?superDistributorId=. */
export function useViewingAs() {
  return useSearchParams().get("superDistributorId") || "";
}

/** Keeps ?superDistributorId= on links so Super_Admin stays in the same read-only view. */
export function withAs(href, as) {
  if (!as) return href;
  return `${href}${href.includes("?") ? "&" : "?"}superDistributorId=${encodeURIComponent(as)}`;
}

export function ReadOnlyBanner({ as }) {
  if (!as) return null;
  return (
    <div className={styles.banner} role="status">
      <Eye size={16} /> You are viewing this Super Distributor&apos;s network read-only.
    </div>
  );
}

export function Tile({ value, label }) {
  return (
    <div className={styles.tile}>
      <div className={styles.tileValue}>{value}</div>
      <div className={styles.tileLabel}>{label}</div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange, label }) {
  return (
    <div className={styles.tabs} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          className={`${styles.tab} ${active === t.id ? styles.tabActive : ""}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count !== undefined && <span className={styles.tabCount}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export const formatNumber = (n) => new Intl.NumberFormat("en-IN").format(n || 0);
export const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

/** ₹8,40,000 (Indian grouping). */
export const formatINR = (n) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n || 0))}`;

/** "+12.4%" / "−3%" / null. */
export const formatGrowth = (g) => (g === null || g === undefined ? null : `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.abs(g)}%`);

export const PERIOD_OPTIONS = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "quarter", label: "This quarter" },
];

export function PeriodPicker({ value, onChange }) {
  return (
    <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Period" value={value} onChange={(e) => onChange(e.target.value)}>
      {PERIOD_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export const monthLabel = (key) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
};

/** IST month key for `date` shifted by `offset` months, e.g. "2026-12". */
export function monthKey(date = new Date(), offset = 0) {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export const monthLong = (key) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** offsets: e.g. [-5..0] for the last 6 months, [-2..12] for targets. */
export function MonthPicker({ value, onChange, offsets, label = "Month" }) {
  const now = new Date();
  return (
    <select className={`${styles.select} ${styles.filterSelect}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {offsets.map((o) => {
        const key = monthKey(now, o);
        return (
          <option key={key} value={key}>
            {monthLong(key)}
            {o === 0 ? " (this month)" : ""}
          </option>
        );
      })}
    </select>
  );
}

/** Formats a target/actual by its unit: inr | count | pct. */
export function formatMetric(value, unit) {
  if (value === null || value === undefined) return "—";
  if (unit === "inr") return formatINR(value);
  if (unit === "pct") return `${value}%`;
  return formatNumber(value);
}

/** Scorecard % with the spec's colours: blue at 85+, amber below, red under 50. */
export function scoreTone(score) {
  if (score === null || score === undefined) return "#cbd5e1";
  if (score >= 85) return "#2563eb";
  if (score >= 50) return "#f59e0b";
  return "#ef4444";
}
