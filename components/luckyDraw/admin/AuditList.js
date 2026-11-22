"use client";

import Link from "next/link";
import React from "react";
import { formatDateTime } from "@/lib/luckyDraw/clientApi";
import { AUDIT_ACTION_LABEL } from "@/lib/luckyDraw/display";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

const describe = (row) => {
  const d = row.details || {};
  if (row.action === "entry_status_changed") return `${d.entryCode || "Entry"}: ${d.from} → ${d.to}`;
  if (row.action === "winner_status_changed") return `${d.from} → ${d.to}`;
  if (row.action === "draw_completed") return `${d.winners ?? 0} winners (${d.source || "draw"})`;
  if (row.action === "winner_replaced") return `Prize level ${d.rank}, drawn from ${d.poolSize} eligible entries`;
  if (row.action === "campaign_suspended") return `Was ${d.from}`;
  if (row.action === "campaign_unsuspended") return `Back to ${d.to}`;
  return "";
};

/** The Lucky Draw audit log as a list. `showCampaign` links each row to its draw (platform view). */
export default function AuditList({ rows, showCampaign = false }) {
  if (!rows.length) return <p className={styles.muted}>Nothing recorded yet.</p>;
  return (
    <ul className={styles.rowList}>
      {rows.map((row) => (
        <li key={row._id} className={`${styles.row} ${styles.rowNoIcon}`}>
          <span className={styles.rowMain}>
            <strong>{AUDIT_ACTION_LABEL[row.action] || row.action}</strong>
            {describe(row) && <span>{describe(row)}</span>}
            {row.reason && <span>“{row.reason}”</span>}
            {showCampaign && (
              <span>
                <Link className={styles.textLink} href={`/admin-lucky-draws/${row.campaignId}`}>Open the draw</Link>
              </span>
            )}
          </span>
          <span className={styles.rowSide}>
            <span>{formatDateTime(row.createdAt)}</span>
            <span>{row.actorRole ? row.actorRole.replace("_", " ") : "System"}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
