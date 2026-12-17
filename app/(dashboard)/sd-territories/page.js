"use client";

// Super Distributor: their region's territories (P1 step 10; spec KRA 05).
//  - Map: state → covered cities (territory, distributor, retailers, leads), and pincode territories.
//  - Coverage: every pincode the network has retailers or leads in, covered or not (gaps first),
//    and how many sit in another distributor's territory. CSV download.
// Super_Admin sees it read-only with ?superDistributorId=.
import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useViewingAs, ReadOnlyBanner, Tabs, Tile, formatNumber } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

async function get(path, as) {
  const res = await fetch(`/api/super-distributor/${path}${as ? `?superDistributorId=${as}` : ""}`, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

const Count = ({ retailers, leads }) => (
  <span className={styles.muted}>
    {formatNumber(retailers)} retailer{retailers === 1 ? "" : "s"} · {formatNumber(leads)} lead{leads === 1 ? "" : "s"}
  </span>
);

function TerritoriesPage() {
  const as = useViewingAs();
  const search = useSearchParams();
  const [tab, setTab] = useState(search.get("tab") === "coverage" ? "coverage" : "map");
  const map = useQuery({ queryKey: ["sd-territory-map", as || ""], queryFn: () => get("territory-map", as), enabled: tab === "map" });
  const coverage = useQuery({ queryKey: ["sd-coverage", as || ""], queryFn: () => get("coverage", as), enabled: tab === "coverage" });
  const [onlyGaps, setOnlyGaps] = useState(false);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Territories</h1>
            <p>Who covers which cities and pincodes in your region, and where your network sells outside them.</p>
          </div>
          {tab === "coverage" && (
            <div className={styles.headerActions}>
              <a className={styles.secondaryButton} href={`/api/super-distributor/coverage?format=csv${as ? `&superDistributorId=${as}` : ""}`}>
                <Download size={16} /> CSV
              </a>
            </div>
          )}
        </div>
        <ReadOnlyBanner as={as} />
        <Tabs label="Territories" active={tab} onChange={setTab} tabs={[{ id: "map", label: "Map" }, { id: "coverage", label: "Coverage" }]} />

        {tab === "map" &&
          (map.error ? (
            <div className={styles.error}>{map.error.message}</div>
          ) : !map.data ? (
            <div className={styles.empty}>Loading…</div>
          ) : !map.data.regions.length ? (
            <section className={styles.card}>
              <div className={styles.empty}>No region is assigned to you yet. ScratchX assigns regions.</div>
            </section>
          ) : (
            <>
              {map.data.regions.map((region) => (
                <section key={region._id} className={styles.card}>
                  <div className={styles.cardHead}>
                    <h2>
                      {region.name} <span className={styles.muted}>({region.code})</span>
                    </h2>
                  </div>
                  {region.states.map((st) => (
                    <details key={st.state} open style={{ borderTop: "1px solid #eef2f7", padding: "10px 0" }}>
                      <summary style={{ cursor: "pointer", fontWeight: 700 }}>
                        {st.state}{" "}
                        <span className={styles.muted} style={{ fontWeight: 400 }}>
                          {st.wholeState ? "whole state" : `districts: ${st.districts.join(", ")}`} · {st.cities.length} cit{st.cities.length === 1 ? "y" : "ies"} covered
                        </span>
                      </summary>
                      {st.cities.length === 0 ? (
                        <p className={styles.muted} style={{ margin: "8px 0 0 16px" }}>
                          No city territories here yet{map.data.pincodeTerritories.length ? " (pincode territories are listed below)" : ""}.
                        </p>
                      ) : (
                        <ul style={{ margin: "8px 0 0", paddingLeft: 24 }}>
                          {st.cities.map((c) => (
                            <li key={`${c.territoryId}-${c.name}`} style={{ margin: "4px 0" }}>
                              <strong>{c.name}</strong> · {c.territory} · {c.distributor || <span style={{ color: "#a16207" }}>no distributor</span>} · <Count retailers={c.retailers} leads={c.leads} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>
                  ))}
                </section>
              ))}
              {map.data.pincodeTerritories.length > 0 && (
                <section className={styles.card}>
                  <div className={styles.cardHead}>
                    <h2>Pincode territories</h2>
                  </div>
                  {map.data.pincodeTerritories.map((t) => (
                    <details key={t.territoryId} style={{ borderTop: "1px solid #eef2f7", padding: "10px 0" }}>
                      <summary style={{ cursor: "pointer" }}>
                        <strong>{t.territory}</strong> · {t.distributor || <span style={{ color: "#a16207" }}>no distributor</span>}{" "}
                        <span className={styles.muted}>· {t.pincodes.length} pincodes</span>
                      </summary>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                        {t.pincodes.map((p) => (
                          <span key={p.pincode} className={styles.chip} title={`${p.retailers} retailers, ${p.leads} leads`}>
                            {p.pincode}
                            {p.retailers + p.leads ? ` · ${p.retailers + p.leads}` : ""}
                          </span>
                        ))}
                      </div>
                    </details>
                  ))}
                </section>
              )}
              {map.data.unassignedTerritories.length > 0 && (
                <p className={styles.muted}>Territories without a distributor: {map.data.unassignedTerritories.join(", ")}.</p>
              )}
            </>
          ))}

        {tab === "coverage" &&
          (coverage.error ? (
            <div className={styles.error}>{coverage.error.message}</div>
          ) : !coverage.data ? (
            <div className={styles.empty}>Loading…</div>
          ) : (
            <>
              <div className={styles.tiles}>
                <Tile value={formatNumber(coverage.data.summary.pincodes)} label="Pincodes with retailers or leads" />
                <Tile value={formatNumber(coverage.data.summary.covered)} label="Covered by a territory" />
                <Tile value={formatNumber(coverage.data.summary.gaps)} label={`Gaps (${formatNumber(coverage.data.summary.retailersInGaps)} retailers, ${formatNumber(coverage.data.summary.leadsInGaps)} leads)`} />
                <Tile value={formatNumber(coverage.data.summary.inAnotherDistributorsTerritory)} label="In another distributor's territory" />
                <Tile value={formatNumber(coverage.data.summary.withoutPincode)} label="Retailers and leads with no pincode" />
              </div>
              <section className={styles.card}>
                <label className={styles.check} style={{ marginBottom: 12 }}>
                  <input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} /> Only gaps
                </label>
                {!coverage.data.rows.length ? (
                  <div className={styles.empty}>No retailer or lead in your network has a pincode yet.</div>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table} style={{ minWidth: 680 }}>
                      <thead>
                        <tr>
                          <th>Pincode</th>
                          <th style={{ textAlign: "right" }}>Retailers</th>
                          <th style={{ textAlign: "right" }}>Leads</th>
                          <th>Covered by</th>
                          <th style={{ textAlign: "right" }}>Outside owner</th>
                        </tr>
                      </thead>
                      <tbody>
                        {coverage.data.rows
                          .filter((r) => !onlyGaps || !r.coveredBy)
                          .map((r) => (
                            <tr key={r.pincode}>
                              <td>
                                <strong>{r.pincode}</strong>
                                <div className={styles.muted}>{r.city || "—"}</div>
                              </td>
                              <td className={styles.num} style={{ textAlign: "right" }}>{formatNumber(r.retailers)}</td>
                              <td className={styles.num} style={{ textAlign: "right" }}>{formatNumber(r.leads)}</td>
                              <td>
                                {r.coveredBy ? (
                                  <>
                                    {r.coveredBy.territory}
                                    <div className={styles.muted}>
                                      {r.coveredBy.distributor || "no distributor"} · by {r.coveredBy.by}
                                    </div>
                                  </>
                                ) : (
                                  <span style={{ color: "#b91c1c", fontWeight: 600 }}>Gap</span>
                                )}
                              </td>
                              <td className={styles.num} style={{ textAlign: "right", color: r.outsideOwner ? "#b91c1c" : undefined, fontWeight: r.outsideOwner ? 700 : 400 }}>
                                {formatNumber(r.outsideOwner)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          ))}
      </div>
    </div>
  );
}

export default function SuperDistributorTerritoriesPage() {
  return (
    <Suspense>
      <TerritoriesPage />
    </Suspense>
  );
}
