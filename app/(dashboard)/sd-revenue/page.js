"use client";

// Super Distributor: regional revenue. Totals and growth, the new / renewal / add-on split,
// MRR and ARR, 6 months, revenue by distributor and the top retailers. Company profitability
// and operating costs are never shown here.
import React, { Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { LineAreaChart } from "@/components/dashboard/smart/charts";
import { useViewingAs, ReadOnlyBanner, PeriodPicker, Tile, formatINR, formatGrowth, formatNumber, formatDate, monthLabel } from "@/components/network/SdShared";
import { useSdRevenueQuery } from "@/hooks/queries/useSdNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

function RevenuePage() {
  const as = useViewingAs();
  const [period, setPeriod] = useState("this_month");
  const { data: r, error } = useSdRevenueQuery(period, as);
  const csv = `/api/super-distributor/reports/revenue?period=${period}${as ? `&superDistributorId=${as}` : ""}`;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Revenue</h1>
            <p>Money your network&apos;s retailers paid ScratchX</p>
          </div>
          <div className={styles.headerActions}>
            <PeriodPicker value={period} onChange={setPeriod} />
            <a className={styles.secondaryButton} href={csv}>
              <Download size={15} /> CSV
            </a>
          </div>
        </div>
        <ReadOnlyBanner as={as} />
        {error && <div className={styles.error}>{error.message}</div>}
        {!r ? (
          <div className={styles.empty}>Loading…</div>
        ) : (
          <>
            <div className={styles.tiles}>
              <Tile value={formatINR(r.revenue.total)} label={`Revenue${formatGrowth(r.revenue.growth) ? ` · ${formatGrowth(r.revenue.growth)}` : ""}`} />
              <Tile value={formatINR(r.mrr.value)} label={`MRR${formatGrowth(r.mrr.growth) ? ` · ${formatGrowth(r.mrr.growth)}` : ""}`} />
              <Tile value={formatINR(r.mrr.arr)} label="ARR (MRR × 12)" />
              <Tile value={formatINR(r.split.new)} label="New subscriptions" />
              <Tile value={formatINR(r.split.renewal)} label="Renewals" />
              <Tile value={formatINR(r.split.addon)} label="Add-ons" />
            </div>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Last 6 months</h2>
              </div>
              <LineAreaChart
                data={r.series.map((x) => ({ label: monthLabel(x.month), value: x.revenue }))}
                highlightIndex={r.series.length - 1}
                valueFormatter={formatINR}
                ariaLabel="Revenue by month"
              />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>By distributor</h2>
              </div>
              {!r.byDistributor.length ? (
                <p className={styles.muted}>No payments in this period.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Distributor</th>
                        <th>Revenue</th>
                        <th>New</th>
                        <th>Renewals</th>
                        <th>Add-ons</th>
                        <th>Payments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.byDistributor.map((d) => (
                        <tr key={d._id}>
                          <td style={{ fontWeight: 600 }}>{d.name}</td>
                          <td className={styles.num}>{formatINR(d.revenue)}</td>
                          <td className={styles.num}>{formatINR(d.new)}</td>
                          <td className={styles.num}>{formatINR(d.renewal)}</td>
                          <td className={styles.num}>{formatINR(d.addon)}</td>
                          <td className={styles.num}>{formatNumber(d.payments)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Top retailers</h2>
              </div>
              {!r.topRetailers.length ? (
                <p className={styles.muted}>No payments in this period.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Retailer</th>
                        <th>Distributor</th>
                        <th>Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.topRetailers.map((x) => (
                        <tr key={x._id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{x.name}</div>
                            <div className={styles.muted}>{x.city || "—"}</div>
                          </td>
                          <td>{x.distributor}</td>
                          <td className={styles.num}>{formatINR(x.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {r.mrr.listPricedSubscriptions > 0 && (
              <p className={styles.hint}>
                MRR counts {r.mrr.listPricedSubscriptions} subscriptions assigned from distributor licences at list price (before GST). Revenue
                above is only what retailers paid ScratchX.
              </p>
            )}
            <SalesExecutiveRevenue rows={r.bySalesExecutive || []} />
            {r.forecast && <Forecast f={r.forecast} />}
            {r.outstandingPaymentsVisible && <OutstandingPayments as={as} />}
          </>
        )}
      </div>
    </div>
  );
}

// P1 step 14: revenue by the retailer's Sales Executive.
function SalesExecutiveRevenue({ rows }) {
  if (!rows.length) return null;
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>By Sales Executive</h2>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Sales Executive</th>
              <th className={styles.num}>Retailers who paid</th>
              <th className={styles.num}>New</th>
              <th className={styles.num}>Renewals</th>
              <th className={styles.num}>Revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x._id || "none"}>
                <td>{x.name}</td>
                <td className={styles.num}>{formatNumber(x.retailers)}</td>
                <td className={styles.num}>{formatINR(x.new)}</td>
                <td className={styles.num}>{formatINR(x.renewal)}</td>
                <td className={styles.num} style={{ fontWeight: 600 }}>
                  {formatINR(x.revenue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// P1 step 14: a simple 30-day forecast, with how it is worked out.
function Forecast({ f }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>Forecast, next {f.horizonDays} days: {formatINR(f.total)}</h2>
      </div>
      <p className={styles.muted} style={{ marginTop: 0 }}>
        Open leads × the chance each stage pays (set by ScratchX), plus renewals due × your renewal rate ({f.renewals.rate}%
        {f.renewals.rateSource === "last_month" ? ", last month" : ", the default target"}). A lead with no estimated value counts at the Core plan price.
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>From</th>
              <th className={styles.num}>Count</th>
              <th className={styles.num}>Value</th>
              <th className={styles.num}>Chance</th>
              <th className={styles.num}>Expected</th>
            </tr>
          </thead>
          <tbody>
            {f.pipeline.byStage.map((s) => (
              <tr key={s.stage}>
                <td>Leads: {s.stage}</td>
                <td className={styles.num}>{formatNumber(s.leads)}</td>
                <td className={styles.num}>{formatINR(s.value)}</td>
                <td className={styles.num}>{s.chance}%</td>
                <td className={styles.num}>{formatINR(s.expected)}</td>
              </tr>
            ))}
            <tr>
              <td>Renewals due</td>
              <td className={styles.num}>{formatNumber(f.renewals.due)}</td>
              <td className={styles.num}>{formatINR(f.renewals.value)}</td>
              <td className={styles.num}>{f.renewals.rate}%</td>
              <td className={styles.num}>{formatINR(f.renewals.expected)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

// P1 step 14, "Authorized" only: plan checkouts still unpaid after 24 hours.
function OutstandingPayments({ as }) {
  const { data, error } = useQuery({
    queryKey: ["sd-network", "outstanding-payments", as || ""],
    queryFn: async () => {
      const res = await fetch(`/api/super-distributor/outstanding-payments${as ? `?superDistributorId=${as}` : ""}`, { credentials: "include" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to load");
      return json.data;
    },
  });
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>Outstanding payments{data ? ` (${formatNumber(data.count)}, ${formatINR(data.total)})` : ""}</h2>
      </div>
      <p className={styles.muted} style={{ marginTop: 0 }}>
        Plan checkouts in your network that were started but not paid within 24 hours. Many are simply abandoned checkouts, not money owed.
      </p>
      {error ? (
        <div className={styles.error}>{error.message}</div>
      ) : !data ? (
        <div className={styles.empty}>Loading…</div>
      ) : !data.rows.length ? (
        <div className={styles.empty}>None.</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Retailer</th>
                <th>Distributor</th>
                <th>Plan</th>
                <th className={styles.num}>Amount</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((x) => (
                <tr key={x._id}>
                  <td>{x.retailer}</td>
                  <td>{x.distributor}</td>
                  <td>{x.plan || "—"}</td>
                  <td className={styles.num}>{formatINR(x.amount)}</td>
                  <td>
                    {formatDate(x.startedAt)} <span className={styles.muted}>({x.daysAgo} days ago)</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function SuperDistributorRevenuePage() {
  return (
    <Suspense>
      <RevenuePage />
    </Suspense>
  );
}
