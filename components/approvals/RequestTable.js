"use client";

// A page of approval requests. Clicking a row opens it (onOpen).
import React from "react";
import { RequestStatus } from "./RequestDetail";
import { formatDateTime } from "./approvalUi";
import { useApprovalTypesQuery } from "@/hooks/queries/useApprovalsQuery";
import styles from "@/components/network/adminNetwork.module.css";

export default function RequestTable({ query, onOpen, showRequester = false, empty, page, setPage }) {
  const { data: types } = useApprovalTypesQuery();
  const { data, isPending, error, isFetching } = query;
  if (error) return <div className={styles.error}>{error.message}</div>;
  if (isPending) return <div className={styles.empty}>Loading…</div>;
  if (!data.requests.length) return <div className={styles.empty}>{empty}</div>;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <>
      <div className={styles.tableWrap} style={{ opacity: isFetching ? 0.6 : 1 }}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Request</th>
              <th>About</th>
              {showRequester && <th>Raised by</th>}
              <th>Status</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {data.requests.map((r) => (
              <tr key={r._id} className={styles.rowLink} onClick={() => onOpen(r._id)}>
                <td>
                  <div style={{ fontWeight: 600 }}>{types?.[r.type]?.label || r.type}</div>
                  <div className={styles.muted}>{r.requestNumber}</div>
                </td>
                <td>{r.subjectLabel || "—"}</td>
                {showRequester && (
                  <td>
                    <div>{r.requesterName}</div>
                    <div className={styles.muted}>{r.requesterRole.replace("_", " ")}</div>
                  </td>
                )}
                <td>
                  <RequestStatus request={r} />
                </td>
                <td className={styles.muted}>{formatDateTime(r.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className={styles.pager}>
          <span>
            Page {page} of {pages}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className={styles.secondaryButton} disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button type="button" className={styles.secondaryButton} disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </div>
      )}
    </>
  );
}
