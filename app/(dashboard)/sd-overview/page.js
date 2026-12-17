"use client";

// Super Distributor home: Regional Overview. Every number comes from
// lib/services/network/metrics.js (definitions D1-D5 in docs/super-distributor.md).
// Super_Admin can open it read-only with ?superDistributorId=.
import React, { Suspense, useState } from "react";
import Link from "next/link";
import { IndianRupee, Users, UserCheck, Store, Rocket, RefreshCw, ChevronRight } from "lucide-react";
import StatCard from "@/components/dashboard/shared/StatCard";
import { LineAreaChart, HBarList } from "@/components/dashboard/smart/charts";
import { useViewingAs, withAs, ReadOnlyBanner, PeriodPicker, formatINR, formatGrowth, formatNumber, monthLabel } from "@/components/network/SdShared";
import { useSdDashboardQuery } from "@/hooks/queries/useSdNetworkQuery";
import net from "@/components/network/adminNetwork.module.css";
import styles from "./sdOverview.module.css";

const pctText = (v) => (v === null || v === undefined ? "—" : `${v}%`);

function Overview() {
  const as = useViewingAs();
  const [period, setPeriod] = useState("this_month");
  const { data, isPending, error } = useSdDashboardQuery(period, as);
  const loading = isPending;
  const m = data;

  return (
    <div className={net.page}>
      <div className={net.container}>
      <header className={net.header}>
        <div>
          <h1>Regional Overview</h1>
          <p>Super Distributor Dashboard</p>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
      </header>
      <ReadOnlyBanner as={as} />
      {error && <div className={net.error}>{error.message}</div>}

      <div className={styles.kpis}>
        <StatCard
          icon={<IndianRupee size={18} />}
          label="Regional MRR"
          value={m && formatINR(m.mrr.value)}
          subtitle={m ? (formatGrowth(m.mrr.growth) ? `${formatGrowth(m.mrr.growth)} growth` : "No earlier month to compare") : ""}
          loading={loading}
        />
        <StatCard
          icon={<UserCheck size={18} />}
          label="Active distributors"
          value={m && `${m.distributors.active} / ${m.distributors.total}`}
          subtitle={m ? `${pctText(m.distributors.activeRate)} active` : ""}
          href={withAs("/sd-network", as)}
          loading={loading}
        />
        <StatCard
          icon={<Users size={18} />}
          label="Sales executives"
          value={m && formatNumber(m.salesExecutives.total)}
          subtitle={m ? `Across ${m.salesExecutives.distributors} distributors` : ""}
          href={withAs("/sd-network?tab=sales-executives", as)}
          loading={loading}
        />
        <StatCard
          icon={<Store size={18} />}
          label="Paying retailers"
          value={m && formatNumber(m.payingRetailers.total)}
          subtitle={m ? `+${formatNumber(m.payingRetailers.newInPeriod)} ${period === "quarter" ? "this quarter" : period === "last_month" ? "last month" : "this month"}` : ""}
          href={withAs("/sd-retailers", as)}
          loading={loading}
        />
        <StatCard
          icon={<Rocket size={18} />}
          label="Campaign activation"
          value={m && pctText(m.activation.rate)}
          subtitle={m ? `${formatNumber(m.activation.activated)} retailers` : ""}
          loading={loading}
        />
        <StatCard
          icon={<RefreshCw size={18} />}
          label="Renewal rate"
          value={m && pctText(m.renewal.rate)}
          subtitle={m ? (m.renewal.due ? `${m.renewal.renewed} of ${m.renewal.due} renewed` : "None due in this period") : ""}
          loading={loading}
        />
      </div>

      {m?.mrr.listPricedSubscriptions > 0 && (
        <p className={net.hint}>
          MRR counts {m.mrr.listPricedSubscriptions} {m.mrr.listPricedSubscriptions === 1 ? "subscription" : "subscriptions"} assigned from
          distributor licences at list price (Core ₹2,099, Smart ₹2,999 a year, before GST), since no retailer payment is recorded for them.
        </p>
      )}

      <section className={net.card}>
        <div className={net.cardHead}>
          <h2>Regional revenue performance</h2>
          <span className={net.muted}>Last 6 months</span>
        </div>
        {m ? (
          <LineAreaChart
            data={m.revenueSeries.map((x) => ({ label: monthLabel(x.month), value: x.revenue }))}
            highlightIndex={m.revenueSeries.length - 1}
            valueFormatter={formatINR}
            ariaLabel="Regional revenue by month"
          />
        ) : (
          <div className={net.empty}>Loading…</div>
        )}
      </section>

      <div className={net.grid2}>
        <section className={net.card}>
          <div className={net.cardHead}>
            <h2>Distributor performance</h2>
          </div>
          {m && !m.byDistributor.length ? (
            <p className={net.muted}>No distributors in your network yet.</p>
          ) : m && m.byDistributor.some((x) => x.score !== null) ? (
            <ScoreBars rows={m.byDistributor} as={as} />
          ) : m ? (
            <>
              <HBarList
                items={m.byDistributor.slice(0, 8).map((x) => ({ label: x.name, value: x.revenue }))}
                valueFormatter={formatINR}
                ariaLabel="Revenue by distributor"
              />
              <p className={net.hint} style={{ marginTop: 10 }}>
                Ranked by revenue this period. Once monthly targets are set, this ranks distributors by their scorecard.
              </p>
            </>
          ) : (
            <div className={net.empty}>Loading…</div>
          )}
        </section>

        <section className={net.card}>
          <div className={net.cardHead}>
            <h2>Requires attention</h2>
          </div>
          {m ? (
            <ul className={styles.attention}>
              <AttentionRow href={withAs("/sd-retailers?tab=awaiting_first_campaign", as)} count={m.attention.awaitingFirstCampaign} label="Retailers awaiting first campaign" />
              <AttentionRow href={withAs("/sd-retailers?tab=renewals", as)} count={m.attention.upcomingRenewals} label="Renewals due in 30 days" />
              {!as && <AttentionRow href="/tickets" count={m.attention.ticketsWithNetwork || 0} label="Support tickets waiting with you" />}
              {!as && <AttentionRow href="/tickets" count={m.attention.openEscalations || 0} label="Escalations open with ScratchX" />}
              <AttentionRow href={withAs("/sd-retailers?tab=at_risk", as)} count={m.attention.atRisk || 0} label="Retailers at risk (no customer activity)" />
              {!as && <AttentionRow href="/tasks?view=network&bucket=overdue" count={m.attention.overdueFollowUps || 0} label="Overdue lead follow-ups" />}
              <AttentionRow href={withAs("/sd-network", as)} count={m.attention.inactiveDistributors} label={`Inactive distributors (${m.distributors.windowDays} days)`} />
              {!as && <AttentionRow href="/requests?box=network" count={m.attention.pendingApprovals} label="Requests in progress" />}
            </ul>
          ) : (
            <div className={net.empty}>Loading…</div>
          )}
        </section>
      </div>
      </div>
    </div>
  );
}

function AttentionRow({ href, count, label }) {
  return (
    <li>
      <Link href={href} className={styles.attentionRow}>
        <span className={`${styles.attentionCount} ${count ? styles.attentionHot : ""}`}>{formatNumber(count)}</span>
        <span className={styles.attentionLabel}>{label}</span>
        <ChevronRight size={16} />
      </Link>
    </li>
  );
}

// Scorecard % per distributor: blue at 85+, amber below, red under 50; highest first.
function ScoreBars({ rows, as }) {
  const scored = rows.filter((r) => r.score !== null).sort((a, b) => b.score - a.score);
  return (
    <ul className={styles.scoreList}>
      {scored.map((r) => {
        const tone = r.score >= 85 ? styles.scoreHigh : r.score >= 50 ? styles.scoreMid : styles.scoreLow;
        return (
          <li key={r._id}>
            <Link href={withAs(`/sd-network/distributors/${r._id}`, as)} className={styles.scoreRow}>
              <span className={styles.scoreName}>{r.name}</span>
              <span className={styles.scoreTrack}>
                <span className={`${styles.scoreFill} ${tone}`} style={{ width: `${Math.min(100, r.score)}%` }} />
              </span>
              <span className={styles.scoreValue}>{r.score}%</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function SuperDistributorOverviewPage() {
  return (
    <Suspense>
      <Overview />
    </Suspense>
  );
}
