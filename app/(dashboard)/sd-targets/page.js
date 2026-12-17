"use client";

// Super Distributor: targets. Their own targets (set by ScratchX) are read-only here; they set
// their distributors' targets one metric at a time, within limits:
//  - for revenue and new paying retailers, the distributors' targets must add up to at least
//    their own target;
//  - no distributor's target may be more than N× (default 2×) their last-3-month average.
import React, { Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useViewingAs, ReadOnlyBanner, MonthPicker, Tabs, monthKey, formatMetric, formatNumber } from "@/components/network/SdShared";
import { useSdTargetsQuery } from "@/hooks/queries/useSdNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

function TargetsPage() {
  const as = useViewingAs();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(monthKey());
  const [metric, setMetric] = useState("revenue");
  const { data: v, error } = useSdTargetsQuery(month, as);
  const [draft, setDraft] = useState({}); // distributorId -> string
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null); // { error, details } | { ok: true }

  // Fill the inputs with what's saved whenever the month or metric changes.
  useEffect(() => {
    if (!v) return;
    setDraft(Object.fromEntries(v.distributors.map((d) => [String(d._id), d.targets[metric] ?? ""])));
    setResult(null);
  }, [v, metric]);

  const meta = v?.metrics.find((m) => m.key === metric);
  const ownValue = v?.own?.[metric];
  const total = Object.values(draft).reduce((t, x) => t + (Number(x) || 0), 0);
  const rowProblem = (id) => result?.details?.find((p) => p.distributorId === id)?.message;
  const readOnly = !!as || (v && !v.editable);

  async function save() {
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch("/api/super-distributor/targets", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          metric,
          targets: v.distributors.map((d) => ({ distributorId: d._id, value: draft[String(d._id)] === "" ? null : Number(draft[String(d._id)]) })),
        }),
      });
      const json = await res.json();
      if (!json.success) setResult({ error: json.error, details: json.details });
      else {
        setResult({ ok: true });
        queryClient.invalidateQueries({ queryKey: ["sd-network"] });
      }
    } catch {
      setResult({ error: "Could not save. Check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Targets</h1>
            <p>Monthly targets for you (set by ScratchX) and for your distributors (set by you)</p>
          </div>
          <MonthPicker value={month} onChange={setMonth} offsets={[-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]} />
        </div>
        <ReadOnlyBanner as={as} />
        {error && <div className={styles.error}>{error.message}</div>}
        {!v ? (
          <div className={styles.empty}>Loading…</div>
        ) : (
          <>
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Your targets</h2>
                <span className={styles.muted}>Set by ScratchX</span>
              </div>
              <div className={styles.tiles}>
                {v.ownMetrics.map((m) => (
                  <div key={m.key} className={styles.tile}>
                    <div className={styles.tileValue}>{formatMetric(v.own[m.key], m.unit)}</div>
                    <div className={styles.tileLabel}>{m.label}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Your distributors&apos; targets</h2>
                {!v.editable && <span className={styles.muted}>Past months can&apos;t change</span>}
              </div>
              <Tabs label="Metric" active={metric} onChange={setMetric} tabs={v.metrics.map((m) => ({ id: m.key, label: m.label }))} />
              <p className={styles.hint} style={{ margin: "12px 0" }}>
                {meta?.additive
                  ? `Each target can be at most ${v.multiplier}× that distributor's average for ${v.averageOver.length} months before now (no history, no limit).${
                      ownValue !== undefined ? ` Together they must reach your own target of ${formatMetric(ownValue, meta.unit)}.` : ""
                    }`
                  : "A rate in %, from 0 to 100. Leave it empty to use the default."}
              </p>
              {!v.distributors.length ? (
                <p className={styles.muted}>No distributors in your network yet.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Distributor</th>
                        <th>3-month average</th>
                        {meta?.additive && <th>Limit</th>}
                        <th style={{ minWidth: 150 }}>Target</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.distributors.map((d) => {
                        const id = String(d._id);
                        const limit = d.limits[metric];
                        const problem = rowProblem(id);
                        return (
                          <tr key={id}>
                            <td style={{ fontWeight: 600 }}>{d.name}</td>
                            <td className={styles.num}>{formatMetric(limit?.average, meta?.unit)}</td>
                            {meta?.additive && <td className={styles.num}>{limit?.cap ? formatMetric(limit.cap, meta.unit) : "No limit"}</td>}
                            <td>
                              <input
                                className={styles.input}
                                inputMode={meta?.unit === "pct" ? "decimal" : "numeric"}
                                aria-label={`${meta?.label} target for ${d.name}`}
                                aria-invalid={!!problem}
                                style={problem ? { borderColor: "#ef4444" } : undefined}
                                value={draft[id] ?? ""}
                                disabled={readOnly}
                                onChange={(e) => setDraft((x) => ({ ...x, [id]: e.target.value.replace(/[^\d.]/g, "") }))}
                              />
                              {problem && <div style={{ color: "#b91c1c", fontSize: 12, marginTop: 4 }}>{problem}</div>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {meta?.additive && v.distributors.length > 0 && (
                <p className={styles.hint} style={{ marginTop: 12 }}>
                  Total: <strong>{meta.unit === "inr" ? formatMetric(total, "inr") : formatNumber(total)}</strong>
                  {ownValue !== undefined && <> of your {formatMetric(ownValue, meta.unit)}</>}
                </p>
              )}
              {result?.error && !result.details?.some((p) => p.distributorId) && <div className={styles.error}>{result.error}</div>}
              {result?.error && result.details?.some((p) => !p.distributorId) && (
                <div className={styles.error}>{result.details.filter((p) => !p.distributorId).map((p) => p.message).join(" ")}</div>
              )}
              {result?.ok && <div className={styles.banner}>Saved.</div>}
              {!readOnly && v.distributors.length > 0 && (
                <div className={styles.headerActions} style={{ marginTop: 12 }}>
                  <button type="button" className={styles.primaryButton} disabled={saving} onClick={save}>
                    {saving ? "Saving…" : `Save ${meta?.label.toLowerCase()} targets`}
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export default function SuperDistributorTargetsPage() {
  return (
    <Suspense>
      <TargetsPage />
    </Suspense>
  );
}
