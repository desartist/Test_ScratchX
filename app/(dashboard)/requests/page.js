"use client";

// Requests for ScratchX, for Super Distributors and Distributors: what I asked for, what
// is waiting for my review (Super Distributor), and everything in my network.
import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import { Tabs } from "@/components/network/SdShared";
import NewRequestModal from "@/components/approvals/NewRequestModal";
import RequestDetail from "@/components/approvals/RequestDetail";
import RequestTable from "@/components/approvals/RequestTable";
import { useApprovalsQuery, useApprovalCountsQuery } from "@/hooks/queries/useApprovalsQuery";
import styles from "@/components/network/adminNetwork.module.css";

function RequestsPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { account } = useAuthContext();
  const isSd = account?.role === "Super_Distributor";
  const [box, setBox] = useState(search.get("box") || "mine");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(search.get("id") || null);
  const [creating, setCreating] = useState(false);
  const query = useApprovalsQuery({ box, page }, { enabled: !!account });
  const { data: counts } = useApprovalCountsQuery(!!account);

  const close = () => {
    setOpenId(null);
    if (search.get("id")) router.replace("/requests");
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Requests</h1>
            <p>Changes only ScratchX can make: ask here, and follow them through to done</p>
          </div>
          <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
            <Plus size={16} /> New request
          </button>
        </div>

        <Tabs
          label="Requests"
          active={box}
          onChange={(next) => {
            setBox(next);
            setPage(1);
          }}
          tabs={[
            { id: "mine", label: "My requests", count: counts?.changesRequired ? `${counts.changesRequired} need changes` : undefined },
            ...(isSd
              ? [
                  { id: "review", label: "Waiting for my review", count: counts?.review || undefined },
                  { id: "network", label: "My network" },
                ]
              : []),
          ]}
        />

        <section className={styles.card}>
          <RequestTable
            query={query}
            onOpen={setOpenId}
            showRequester={box !== "mine"}
            page={page}
            setPage={setPage}
            empty={box === "review" ? "Nothing waiting for your review." : box === "network" ? "No requests in your network yet." : "You haven't raised any requests yet."}
          />
        </section>
      </div>

      {creating && (
        <NewRequestModal
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setBox("mine");
            setOpenId(created._id);
          }}
        />
      )}
      {openId && <RequestDetail id={openId} onClose={close} />}
    </div>
  );
}

export default function Requests() {
  return (
    <Suspense>
      <RequestsPage />
    </Suspense>
  );
}
