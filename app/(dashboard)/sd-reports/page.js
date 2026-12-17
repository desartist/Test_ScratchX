"use client";

// Super Distributor: CSV exports of their network. Contacts stay masked in the files too.
import React, { Suspense, useState } from "react";
import { Download } from "lucide-react";
import { useViewingAs, ReadOnlyBanner, PeriodPicker } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

const REPORTS = [
  { type: "distributors", title: "Distributors", text: "Every distributor with retailers, paying retailers, Sales Executives, leads and territories." },
  { type: "retailers", title: "Retailers", text: "Every retailer with plan, renewal date, paying status and campaign counts. Contacts masked unless ScratchX authorized you." },
  { type: "leads", title: "Leads", text: "The network's lead pipeline with status, distributor and next follow-up. Contacts masked unless ScratchX authorized you." },
  { type: "revenue", title: "Revenue by distributor", text: "New, renewal and add-on revenue per distributor for the period you pick.", period: true },
  { type: "scorecard", title: "Distributor scorecards", text: "This month's score for each distributor, with every component's achievement." },
  { type: "earnings", title: "Your earnings", text: "Your override commission lines, month by month, with status." },
  { type: "payouts", title: "Your payouts", text: "Payouts ScratchX has made to you, with references." },
  { type: "renewals", title: "Renewals", text: "Plans ending in the next 30 days and plans that ended without a renewal." },
  { type: "campaigns", title: "Campaigns", text: "Every Instant Win campaign and Lucky Draw, with scans or entries. No customer details." },
  { type: "tasks", title: "Tasks", text: "Tasks and follow-ups across your network, with on-time status." },
  { type: "tickets", title: "Support tickets", text: "Your network's tickets: who raised them, where they are, escalations." },
];

function ReportsPage() {
  const as = useViewingAs();
  const [period, setPeriod] = useState("this_month");
  const href = (r) => {
    const q = new URLSearchParams();
    if (r.period) q.set("period", period);
    if (as) q.set("superDistributorId", as);
    const qs = q.toString();
    return `/api/super-distributor/reports/${r.type}${qs ? `?${qs}` : ""}`;
  };
  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Reports</h1>
            <p>Download your network as CSV files</p>
          </div>
        </div>
        <ReadOnlyBanner as={as} />
        <div className={styles.grid2}>
          {REPORTS.map((r) => (
            <section key={r.type} className={styles.card}>
              <div className={styles.cardHead}>
                <h2>{r.title}</h2>
              </div>
              <p className={styles.hint} style={{ marginBottom: 14 }}>
                {r.text}
              </p>
              <div className={styles.headerActions}>
                {r.period && <PeriodPicker value={period} onChange={setPeriod} />}
                <a className={styles.primaryButton} href={href(r)}>
                  <Download size={15} /> Download CSV
                </a>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SuperDistributorReportsPage() {
  return (
    <Suspense>
      <ReportsPage />
    </Suspense>
  );
}
