"use client";

// Super_Admin: every approval request. Pending first; approve (which applies the change),
// reject or ask for changes; retry anything approved that could not be applied.
import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { Tabs } from "@/components/network/SdShared";
import RequestDetail from "@/components/approvals/RequestDetail";
import RequestTable from "@/components/approvals/RequestTable";
import { useApprovalsQuery, useApprovalCountsQuery, useApprovalTypesQuery } from "@/hooks/queries/useApprovalsQuery";
import styles from "@/components/network/adminNetwork.module.css";

function ApprovalsPage() {
  const search = useSearchParams();
  const [status, setStatus] = useState("pending");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(search.get("id") || null);
  const query = useApprovalsQuery({ box: "inbox", status: status === "all" ? "" : status, type, q: q.trim(), page });
  const { data: counts } = useApprovalCountsQuery(true);
  const { data: types } = useApprovalTypesQuery();
  const reset = (fn) => (value) => {
    fn(value);
    setPage(1);
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Approvals</h1>
            <p>Requests from Super Distributors and Distributors. Approving applies the change at once.</p>
          </div>
        </div>

        <Tabs
          label="Status"
          active={status}
          onChange={reset(setStatus)}
          tabs={[
            { id: "pending", label: "Waiting", count: counts?.pending },
            { id: "failed", label: "Not applied", count: counts?.failed || undefined },
            { id: "executed", label: "Done" },
            { id: "rejected", label: "Rejected" },
            { id: "changes_required", label: "Changes asked" },
            { id: "all", label: "All" },
          ]}
        />

        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <div className={styles.search} style={{ position: "relative" }}>
              <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
              <input
                className={styles.input}
                style={{ paddingLeft: 36 }}
                aria-label="Search requests"
                placeholder="Request number, subject or requester"
                value={q}
                onChange={(e) => reset(setQ)(e.target.value)}
              />
            </div>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Type" value={type} onChange={(e) => reset(setType)(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(types || {}).map(([value, t]) => (
                <option key={value} value={value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <RequestTable query={query} onOpen={setOpenId} showRequester page={page} setPage={setPage} empty="No requests here." />
        </section>
      </div>
      {openId && <RequestDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

export default function AdminApprovals() {
  return (
    <Suspense>
      <ApprovalsPage />
    </Suspense>
  );
}
