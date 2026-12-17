"use client";

// Super Distributor: one distributor in their network — numbers, lead pipeline,
// Sales Executives, territories and newest retailers (contacts masked). Read-only;
// requests (transfer, suspend, …) arrive with the approval system.
import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { StatusBadge } from "@/components/network/AdminModal";
import { useViewingAs, withAs, ReadOnlyBanner, Tile, formatNumber, formatDate } from "@/components/network/SdShared";
import { useSdDistributorQuery } from "@/hooks/queries/useSdNetworkQuery";
import NewRequestModal from "@/components/approvals/NewRequestModal";
import PerformanceSection from "@/components/network/PerformanceSection";
import styles from "@/components/network/adminNetwork.module.css";

function DistributorPage() {
  const { id } = useParams();
  const router = useRouter();
  const as = useViewingAs();
  const { data, isPending, error } = useSdDistributorQuery(id, as);
  const [requesting, setRequesting] = useState(false);

  const back = (
    <button type="button" className={styles.back} onClick={() => router.push(withAs("/sd-network", as))}>
      <ArrowLeft size={16} /> Back
    </button>
  );
  if (error || isPending) {
    return (
      <div className={styles.page}>
        <div className={styles.container}>
          {back}
          {error ? <div className={styles.error}>{error.message}</div> : <div className={styles.empty}>Loading…</div>}
        </div>
      </div>
    );
  }

  const { distributor: d, territories, salesExecutives, leadPipeline, recentRetailers } = data;
  const maxStage = Math.max(1, ...leadPipeline.map((s) => s.count));

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        {back}
        <ReadOnlyBanner as={as} />
        <div className={styles.header}>
          <div>
            <h1>{d.companyName || d.name}</h1>
            <p>
              {d.name} · {d.email}
              {d.phone ? ` · ${d.phone}` : ""} · <StatusBadge status={d.status} />
            </p>
          </div>
          <div className={styles.headerActions}>
            <Link href={withAs(`/sd-retailers?distributorId=${d._id}`, as)} className={styles.secondaryButton}>
              See their retailers
            </Link>
            {/* Super_Admin viewing read-only acts from the admin screens instead. */}
            {!as && (
              <button type="button" className={styles.primaryButton} onClick={() => setRequesting(true)}>
                Raise a request
              </button>
            )}
          </div>
        </div>

        <div className={styles.tiles}>
          <Tile value={formatNumber(d.retailerCount)} label="Retailers" />
          <Tile value={formatNumber(d.payingRetailerCount)} label="Paying retailers" />
          <Tile value={formatNumber(d.salesExecutiveCount)} label="Sales Executives" />
          <Tile value={formatNumber(d.openLeadCount)} label="Open leads" />
          <Tile value={formatNumber(d.territoryCount)} label="Territories" />
        </div>

        <div className={styles.grid2}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Lead pipeline</h2>
            </div>
            <div className={styles.pipeline}>
              {leadPipeline.map((stage) => (
                <div key={stage.status} className={styles.pipelineRow}>
                  <span>{stage.status}</span>
                  <div className={styles.pipelineBar}>
                    <div className={styles.pipelineFill} style={{ width: `${(stage.count / maxStage) * 100}%` }} />
                  </div>
                  <span className={styles.num} style={{ textAlign: "right" }}>
                    {stage.count}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Territories</h2>
            </div>
            {!territories.length ? (
              <p className={styles.muted}>No territory assigned.</p>
            ) : (
              <div className={styles.pipeline}>
                {territories.map((t) => (
                  <div key={t._id}>
                    <div style={{ fontWeight: 600 }}>
                      {t.name} {t.status !== "active" && <StatusBadge status={t.status} />}
                    </div>
                    <div className={styles.muted}>
                      {[t.cities.map((c) => c.name).join(", "), t.pincodes.length ? `${t.pincodes.length} pincodes` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <PerformanceSection distributorId={d._id} distributorName={d.companyName || d.name} as={as} />

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>Sales Executives</h2>
          </div>
          {!salesExecutives.length ? (
            <p className={styles.muted}>None yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Retailers</th>
                    <th>Leads</th>
                    <th>Demos</th>
                    <th>Converted</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {salesExecutives.map((e) => (
                    <tr key={e._id}>
                      <td style={{ fontWeight: 600 }}>{e.name}</td>
                      <td className={styles.num}>{e.retailerCount}</td>
                      <td className={styles.num}>{e.leadCount}</td>
                      <td className={styles.num}>{e.demoCount}</td>
                      <td className={styles.num}>
                        {e.convertedCount}
                        {e.conversionRate !== null && <span className={styles.muted}> ({e.conversionRate}%)</span>}
                      </td>
                      <td>
                        <StatusBadge status={e.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>Newest retailers</h2>
            <Link href={withAs(`/sd-retailers?distributorId=${d._id}`, as)} className={styles.muted}>
              See all
            </Link>
          </div>
          {!recentRetailers.length ? (
            <p className={styles.muted}>No retailers yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Retailer</th>
                    <th>Plan</th>
                    <th>Valid until</th>
                    <th>Campaigns</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRetailers.map((r) => (
                    <tr key={r._id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.businessName}</div>
                        <div className={styles.muted}>{r.city || "—"}</div>
                      </td>
                      <td>{r.plan ? `${r.plan} · ${r.subscriptionStatus}` : <span className={styles.muted}>No plan</span>}</td>
                      <td>{formatDate(r.validUntil)}</td>
                      <td className={styles.num}>{r.campaigns.instantWinLive + r.campaigns.luckyDraws}</td>
                      <td>{formatDate(r.joinedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {requesting && (
        <NewRequestModal
          onClose={() => setRequesting(false)}
          onCreated={() => {
            setRequesting(false);
            router.push("/requests");
          }}
          types={["SUSPEND_DISTRIBUTOR", "TERMINATE_DISTRIBUTOR", "TRANSFER_DISTRIBUTOR", "ASSIGN_TERRITORY"]}
          initial={{ payload: { distributorId: String(d._id) } }}
        />
      )}
    </div>
  );
}

export default function SuperDistributorDistributorPage() {
  return (
    <Suspense>
      <DistributorPage />
    </Suspense>
  );
}
