"use client";

// Super Distributor: override commission on their network's retailer plans
// (docs/super-distributor.md, P1 step 7). Accruing this month, pending ScratchX's approval,
// approved (awaiting payout) and paid; the month's lines; a statement (CSV / printable);
// a dispute on any line; and, if ScratchX allows it, their distributors' earnings.
import React, { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { useViewingAs, ReadOnlyBanner, Tile, formatINR } from "@/components/network/SdShared";
import NewRequestModal from "@/components/approvals/NewRequestModal";
import PayoutHistory from "@/components/network/PayoutHistory";
import styles from "@/components/network/adminNetwork.module.css";

const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const STATUS_COLORS = { pending: "#a16207", approved: "#4338ca", paid: "#15803d" };

function currentMonth() {
  const d = new Date(Date.now() + 330 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function getEarnings(month, as) {
  const qs = new URLSearchParams({ month, ...(as ? { superDistributorId: as } : {}) });
  const res = await fetch(`/api/super-distributor/earnings?${qs}`, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

const inr2 = (n) => `${n < 0 ? "−" : ""}₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n || 0))}`;

export default function SuperDistributorEarningsPage() {
  const as = useViewingAs();
  const [month, setMonth] = useState(currentMonth);
  const [disputeFor, setDisputeFor] = useState(null);
  const { data, error, isPending } = useQuery({ queryKey: ["sd-earnings", month, as || ""], queryFn: () => getEarnings(month, as), placeholderData: keepPreviousData });
  const months = [...new Set([currentMonth(), ...(data?.months || [])])].sort().reverse();
  const s = data?.summary;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Earnings</h1>
            <p>Your override commission on your network&apos;s retailer plans, before GST.</p>
          </div>
          <div className={styles.headerActions}>
            <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
            {!as && (
              <>
                <a className={styles.secondaryButton} href={`/api/earnings/statement?month=${month}&format=csv`}>
                  <Download size={16} /> CSV
                </a>
                <a className={styles.secondaryButton} href={`/earnings-statement?month=${month}`} target="_blank" rel="noreferrer">
                  <Printer size={16} /> Statement
                </a>
              </>
            )}
          </div>
        </div>
        <ReadOnlyBanner as={as} />
        {error && <div className={styles.error}>{error.message}</div>}

        {s && (
          <div className={styles.tiles}>
            <Tile value={inr2(s.accruingThisMonth)} label={`Accruing in ${monthName(s.month)}`} />
            <Tile value={inr2(s.pending)} label="Pending ScratchX approval" />
            <Tile value={inr2(s.approved)} label="Approved, awaiting payout" />
            <Tile value={inr2(s.paid)} label="Paid" />
          </div>
        )}

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>{monthName(month)}</h2>
          </div>
          {isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data?.lines.length ? (
            <div className={styles.empty}>
              No override commission this month. It is earned when a retailer in your network pays for a plan, or a distributor assigns one from a licence, and your
              override rate is set.
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table} style={{ minWidth: 760 }}>
                <thead>
                  <tr>
                    <th>Retailer</th>
                    <th>From</th>
                    <th>Type</th>
                    <th style={{ textAlign: "right" }}>Before GST</th>
                    <th style={{ textAlign: "right" }}>Rate</th>
                    <th style={{ textAlign: "right" }}>Earning</th>
                    <th>Status</th>
                    {!as && <th aria-label="Dispute" />}
                  </tr>
                </thead>
                <tbody>
                  {data.lines.map((l) => (
                    <tr key={l._id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{l.retailer}</div>
                        <div className={styles.muted}>
                          {new Date(l.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}
                          {l.planType ? ` · ${l.planType}` : ""}
                        </div>
                      </td>
                      <td>{l.fromDistributor || "—"}</td>
                      <td>
                        {l.kindLabel}
                        <div className={styles.muted}>{l.kind === "override" || l.kind === "direct" ? l.basisLabel : l.notes || ""}</div>
                      </td>
                      <td className={styles.num} style={{ textAlign: "right" }}>
                        {l.base ? inr2(l.base) : "—"}
                      </td>
                      <td className={styles.num} style={{ textAlign: "right" }}>
                        {l.rate != null ? `${l.rate}%` : "—"}
                      </td>
                      <td className={styles.num} style={{ textAlign: "right", fontWeight: 600, color: l.amount < 0 ? "#b91c1c" : undefined }}>
                        {inr2(l.amount)}
                      </td>
                      <td style={{ color: STATUS_COLORS[l.status], fontWeight: 600 }}>{l.status}</td>
                      {!as && (
                        <td style={{ textAlign: "right" }}>
                          {l.disputable && (
                            <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setDisputeFor(l)}>
                              Dispute
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {data?.subordinates && (
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Your distributors&apos; earnings · {monthName(month)}</h2>
            </div>
            {!data.subordinates.length ? (
              <div className={styles.empty}>No distributors yet.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Distributor</th>
                      <th style={{ textAlign: "right" }}>Pending</th>
                      <th style={{ textAlign: "right" }}>Approved</th>
                      <th style={{ textAlign: "right" }}>Paid</th>
                      <th style={{ textAlign: "right" }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.subordinates.map((d) => (
                      <tr key={d._id}>
                        <td>{d.name}</td>
                        <td className={styles.num} style={{ textAlign: "right" }}>{formatINR(d.pending)}</td>
                        <td className={styles.num} style={{ textAlign: "right" }}>{formatINR(d.approved)}</td>
                        <td className={styles.num} style={{ textAlign: "right" }}>{formatINR(d.paid)}</td>
                        <td className={styles.num} style={{ textAlign: "right", fontWeight: 600 }}>{formatINR(d.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
        {!as && (
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Payouts</h2>
            </div>
            <PayoutHistory />
          </section>
        )}
      </div>

      {disputeFor && (
        <NewRequestModal
          onClose={() => setDisputeFor(null)}
          onCreated={() => setDisputeFor(null)}
          types={["COMMISSION_ADJUSTMENT"]}
          initial={{ type: "COMMISSION_ADJUSTMENT", payload: { commissionId: String(disputeFor._id) } }}
          locked={{ commissionId: `${disputeFor.kindLabel} on ${disputeFor.retailer} · ${inr2(disputeFor.amount)}` }}
        />
      )}
    </div>
  );
}
