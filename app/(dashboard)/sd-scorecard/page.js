"use client";

// Super Distributor: My Scorecard. The month's score out of 100, each component with its
// weight, actual, target and achievement, the 6-month trend, and every distributor's score.
// Components with no target or no data are "Not scored" and the rest are re-weighted.
import React, { Suspense, useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { useViewingAs, withAs, ReadOnlyBanner, MonthPicker, monthKey, monthLabel, formatMetric, scoreTone } from "@/components/network/SdShared";
import { useSdScorecardQuery } from "@/hooks/queries/useSdNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

// How each component's actual and target are shown.
const UNIT = {
  revenueGrowth: "inr",
  retailerAcquisition: "count",
  distributorPerformance: "pct",
  retention: "pct",
  activation: "pct",
  networkExpansion: "count",
  salesProductivity: "pct",
  revenue: "inr",
  newPayingRetailers: "count",
  renewals: "pct",
  leadConversion: "pct",
};

function Bar({ value }) {
  return (
    <div className={styles.pipelineBar} style={{ height: 10 }}>
      <div className={styles.pipelineFill} style={{ width: `${Math.max(0, Math.min(100, value || 0))}%`, background: scoreTone(value) }} />
    </div>
  );
}

function ScorecardPage() {
  const as = useViewingAs();
  const [month, setMonth] = useState(monthKey());
  const { data: c, error, isFetching } = useSdScorecardQuery(month, as);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>My Scorecard</h1>
            <p>How your whole network is doing against this month&apos;s targets</p>
          </div>
          <MonthPicker value={month} onChange={setMonth} offsets={[-5, -4, -3, -2, -1, 0]} />
        </div>
        <ReadOnlyBanner as={as} />
        {error && <div className={styles.error}>{error.message}</div>}
        {!c ? (
          <div className={styles.empty}>Loading…</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 20, opacity: isFetching ? 0.6 : 1 }}>
            <div className={styles.grid2}>
              <section className={styles.card}>
                <span className={styles.label}>Score</span>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "8px 0 12px" }}>
                  <span style={{ fontSize: 44, fontWeight: 800, color: scoreTone(c.score) }}>{c.score ?? "—"}</span>
                  <span className={styles.muted}>{c.score === null ? "Nothing could be scored yet" : "out of 100"}</span>
                </div>
                <Bar value={c.score} />
                {c.renormalised && (
                  <p className={styles.hint} style={{ display: "flex", gap: 6, marginTop: 12 }}>
                    <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                    Parts marked &quot;Not scored&quot; have no target or nothing to measure yet. They are left out, and the other parts are
                    re-weighted to make 100, so a missing target never counts as zero.
                  </p>
                )}
              </section>
              <section className={styles.card}>
                <span className={styles.label}>Last 6 months</span>
                <div className={styles.pipeline} style={{ marginTop: 12 }}>
                  {c.trend.map((t) => (
                    <div key={t.month} className={styles.pipelineRow}>
                      <span>
                        {monthLabel(t.month)} {t.source === "live" ? <span className={styles.muted}>(so far)</span> : null}
                      </span>
                      <Bar value={t.score} />
                      <span className={styles.num} style={{ textAlign: "right" }}>
                        {t.score ?? "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Components</h2>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Weight</th>
                      <th>Actual</th>
                      <th>Target</th>
                      <th style={{ minWidth: 140 }}>Achievement</th>
                      <th>Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.components.map((p) => (
                      <tr key={p.key}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{p.label}</div>
                          <div className={styles.muted}>{p.measure}</div>
                        </td>
                        <td className={styles.num}>
                          {p.weight}
                          {p.scored && p.effectiveWeight !== p.weight && <div className={styles.muted}>→ {p.effectiveWeight}</div>}
                        </td>
                        <td className={styles.num}>{formatMetric(p.actual, UNIT[p.key])}</td>
                        <td className={styles.num}>{p.key === "distributorPerformance" ? "—" : formatMetric(p.target, UNIT[p.key])}</td>
                        <td>
                          {p.scored ? (
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 44px", gap: 8, alignItems: "center" }}>
                              <Bar value={p.achievement} />
                              <span className={styles.num}>{p.achievement}%</span>
                            </div>
                          ) : (
                            <span className={styles.muted}>Not scored · {p.notScoredReason}</span>
                          )}
                        </td>
                        <td className={styles.num}>{p.points ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Distributors</h2>
                {!as && (
                  <Link href="/sd-targets" className={styles.secondaryButton}>
                    Set their targets
                  </Link>
                )}
              </div>
              {!c.distributors.length ? (
                <p className={styles.muted}>No distributors in your network yet.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Distributor</th>
                        <th style={{ minWidth: 160 }}>Score</th>
                        {c.distributors[0].components.map((p) => (
                          <th key={p.key}>{p.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {c.distributors.map((d) => (
                        <tr key={d._id}>
                          <td>
                            <Link href={withAs(`/sd-network/distributors/${d._id}`, as)} style={{ fontWeight: 600 }}>
                              {d.name}
                            </Link>
                          </td>
                          <td>
                            {d.score === null ? (
                              <span className={styles.muted}>Not scored</span>
                            ) : (
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 44px", gap: 8, alignItems: "center" }}>
                                <Bar value={d.score} />
                                <span className={styles.num}>{d.score}</span>
                              </div>
                            )}
                          </td>
                          {d.components.map((p) => (
                            <td key={p.key} className={styles.num}>
                              {p.scored ? `${p.achievement}%` : <span className={styles.muted}>—</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export default function SuperDistributorScorecardPage() {
  return (
    <Suspense>
      <ScorecardPage />
    </Suspense>
  );
}
