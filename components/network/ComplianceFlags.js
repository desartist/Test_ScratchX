"use client";

// The compliance flags list (P1 step 11), shared by the Super Distributor's and ScratchX's pages.
// `onResolve(flag)` is given only to ScratchX (only ScratchX resolves).
import React from "react";
import { formatDate } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

export const FLAG_TYPE_LABELS = { out_of_territory: "Outside territory", expired_documents: "Expired documents", complaint: "Complaint", other: "Other" };
export const SEVERITY_COLORS = { low: "#64748b", medium: "#a16207", high: "#b91c1c" };
const ROLE = { Distributor: "Distributor", Super_Distributor: "Super Distributor" };

export default function ComplianceFlags({ flags, showNetwork = false, onResolve }) {
  if (!flags.length) return <div className={styles.empty}>No flags here.</div>;
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table} style={{ minWidth: 720 }}>
        <thead>
          <tr>
            <th>Flag</th>
            <th>On</th>
            <th>Raised</th>
            <th>Status</th>
            {onResolve && <th aria-label="Actions" />}
          </tr>
        </thead>
        <tbody>
          {flags.map((f) => (
            <tr key={f._id}>
              <td>
                <div style={{ fontWeight: 600 }}>{f.title}</div>
                <div className={styles.muted}>
                  <span style={{ color: SEVERITY_COLORS[f.severity], fontWeight: 700, textTransform: "uppercase", fontSize: 11 }}>{f.severity}</span> · {FLAG_TYPE_LABELS[f.type]}
                </div>
                {f.details && <div className={styles.muted} style={{ maxWidth: 420 }}>{f.details}</div>}
              </td>
              <td>
                <div>{f.account.name}</div>
                <div className={styles.muted}>
                  {ROLE[f.account.role]}
                  {showNetwork && f.network ? ` · ${f.network}'s network` : ""}
                </div>
              </td>
              <td>
                {formatDate(f.createdAt)}
                <div className={styles.muted}>{f.raisedByName}</div>
              </td>
              <td>
                {f.status === "open" ? (
                  <span style={{ color: "#b91c1c", fontWeight: 600 }}>Open</span>
                ) : (
                  <>
                    <span style={{ color: "#15803d", fontWeight: 600 }}>Resolved {formatDate(f.resolvedAt)}</span>
                    {f.resolutionNote && <div className={styles.muted}>{f.resolutionNote}</div>}
                  </>
                )}
              </td>
              {onResolve && (
                <td style={{ textAlign: "right" }}>
                  {f.status === "open" && (
                    <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => onResolve(f)}>
                      Resolve
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
