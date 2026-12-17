"use client";

// Super_Admin: one Super Distributor's monthly targets (on their admin page). Every save
// needs a reason. Leave a box empty to clear that target.
import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import ReasonField from "./ReasonField";
import { MonthPicker, monthKey } from "./SdShared";
import { useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "./adminNetwork.module.css";

async function getTargets(sdId, month) {
  const res = await fetch(`/api/admin/targets?superDistributorId=${sdId}&month=${month}`, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

export default function SdTargetsCard({ sdId }) {
  const [month, setMonth] = useState(monthKey());
  const { data, error } = useQuery({ queryKey: ["admin-network", "targets", sdId, month], queryFn: () => getTargets(sdId, month) });
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>Targets</h2>
        <div className={styles.headerActions}>
          <Link href={`/sd-scorecard?superDistributorId=${sdId}`} className={styles.secondaryButton}>
            Scorecard
          </Link>
          <MonthPicker value={month} onChange={setMonth} offsets={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]} />
        </div>
      </div>
      {error && <div className={styles.error}>{error.message}</div>}
      {/* Re-mount the form per month so it starts from what is saved. */}
      {data && <TargetsForm key={`${month}-${JSON.stringify(data.targets)}`} sdId={sdId} month={month} data={data} />}
    </section>
  );
}

function TargetsForm({ sdId, month, data }) {
  const [values, setValues] = useState(() => Object.fromEntries(data.metrics.map((m) => [m.key, data.targets[m.key] ?? ""])));
  const [reason, setReason] = useState("");
  const mutation = useAdminNetworkMutation();
  const changed = data.metrics.some((m) => String(values[m.key]) !== String(data.targets[m.key] ?? ""));

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        const payload = Object.fromEntries(data.metrics.map((m) => [m.key, values[m.key] === "" ? null : Number(values[m.key])]));
        mutation.mutate(
          { method: "PUT", url: "/api/admin/targets", body: { superDistributorId: sdId, month, values: payload, reason: reason.trim() } },
          { onSuccess: () => setReason("") }
        );
      }}
    >
      <div className={styles.pair}>
        {data.metrics.map((m) => (
          <div key={m.key} className={styles.field}>
            <label className={styles.label} htmlFor={`t-${m.key}`}>
              {m.label} {m.unit === "inr" ? "(₹)" : m.unit === "pct" ? "(%)" : ""}
            </label>
            <input
              id={`t-${m.key}`}
              className={styles.input}
              inputMode={m.unit === "pct" ? "decimal" : "numeric"}
              placeholder={m.key === "renewalRate" ? "Default 85" : m.key === "activationRate" ? "Default 75" : "Not set"}
              value={values[m.key]}
              onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value.replace(/[^\d.]/g, "") }))}
            />
          </div>
        ))}
      </div>
      <ReasonField id={`targets-reason-${month}`} value={reason} onChange={setReason} />
      {mutation.error && <div className={styles.error}>{mutation.error.message}</div>}
      {mutation.isSuccess && !changed && <div className={styles.banner}>Saved.</div>}
      <div className={styles.headerActions}>
        <button type="submit" className={styles.primaryButton} disabled={!changed || !reason.trim() || mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save targets"}
        </button>
      </div>
    </form>
  );
}
