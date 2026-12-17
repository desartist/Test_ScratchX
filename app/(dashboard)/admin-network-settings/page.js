"use client";

// Super_Admin: network scorecard settings — the two weight sets (each must add up to 100),
// the default renewal and activation targets, the target limit, and the metric windows.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Field } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import { useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

async function getSettings() {
  const res = await fetch("/api/admin/scorecard-settings", { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

const NUMBERS = [
  ["defaultRenewalTarget", "Default renewal target (%)", "Used when no renewal target is set."],
  ["defaultActivationTarget", "Default activation target (%)", "Used when no activation target is set."],
  ["targetMaxMultiplier", "Target limit (× 3-month average)", "A distributor target can't be above this multiple of their recent average."],
  ["activeWindowDays", "Active distributor window (days)", "A distributor is active with a payment or new paying retailer in this many days."],
  ["renewalGraceDays", "Renewal grace (days)", "A renewal counts if it happens within this many days after expiry."],
  ["upcomingRenewalDays", "Upcoming renewals (days)", "How far ahead \"Renewals due\" looks."],
  ["complianceFlagLow", "Compliance: points per open low flag", "Taken off the 100-point Compliance score."],
  ["complianceFlagMedium", "Compliance: points per open medium flag", "Taken off the 100-point Compliance score."],
  ["complianceFlagHigh", "Compliance: points per open high flag", "Taken off the 100-point Compliance score."],
  ["compliancePolicyRejection", "Compliance: points per policy rejection", "Each request rejected for policy in the month."],
  ["complianceDocumentRejected", "Compliance: points per rejected document", "Each request document ScratchX rejected in the month."],
  ["forecastNewLead", "Forecast: % of New Lead that pays", "Used in the Super Distributor's revenue forecast."],
  ["forecastContacted", "Forecast: % of Contacted that pays", "Used in the revenue forecast."],
  ["forecastMeetingScheduled", "Forecast: % of Meeting Scheduled that pays", "Used in the revenue forecast."],
  ["forecastDemoCompleted", "Forecast: % of Demo Completed that pays", "Used in the revenue forecast."],
  ["forecastProposalShared", "Forecast: % of Proposal Shared that pays", "Used in the revenue forecast."],
  ["forecastNegotiation", "Forecast: % of Negotiation that pays", "Used in the revenue forecast."],
  ["escalationSlaHours", "Escalation SLA (hours)", "An escalated network ticket is on time if ScratchX resolves it within this many hours."],
  ["atRiskInactiveDays", "At risk after (days)", "A paying retailer with no customer scans or Lucky Draw entries in this many days is at risk."],
];

export default function AdminNetworkSettingsPage() {
  const { data, error } = useQuery({ queryKey: ["admin-network", "scorecard-settings"], queryFn: getSettings });
  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Scorecard settings</h1>
            <p>How Super Distributors and distributors are scored. Changes apply to every network at once.</p>
          </div>
        </div>
        {error && <div className={styles.error}>{error.message}</div>}
        {data ? <SettingsForm key={JSON.stringify(data.settings)} data={data} /> : !error && <div className={styles.empty}>Loading…</div>}
      </div>
    </div>
  );
}

function WeightTable({ title, components, weights, onChange }) {
  const total = components.reduce((t, c) => t + (Number(weights[c.key]) || 0), 0);
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>{title}</h2>
        <span className={styles.num} style={{ fontWeight: 700, color: total === 100 ? "#15803d" : "#b91c1c" }}>
          Total {total} / 100
        </span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <tbody>
            {components.map((c) => (
              <tr key={c.key}>
                <td>
                  <div style={{ fontWeight: 600 }}>{c.label}</div>
                  <div className={styles.muted}>{c.measure}</div>
                </td>
                <td style={{ width: 110 }}>
                  <input
                    className={styles.input}
                    inputMode="numeric"
                    aria-label={`${c.label} weight`}
                    value={weights[c.key]}
                    onChange={(e) => onChange({ ...weights, [c.key]: e.target.value.replace(/\D/g, "") })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SettingsForm({ data }) {
  const s = data.settings;
  const [sdWeights, setSdWeights] = useState(s.sdScorecardWeights);
  const [dWeights, setDWeights] = useState(s.distributorScorecardWeights);
  const [numbers, setNumbers] = useState(Object.fromEntries(NUMBERS.map(([k]) => [k, s[k]])));
  const [reason, setReason] = useState("");
  const [showSubordinateEarnings, setShowSubordinateEarnings] = useState(!!s.sdCanSeeSubordinateEarnings);
  const mutation = useAdminNetworkMutation();
  const asInts = (w) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Number(v)]));
  const sum = (w) => Object.values(w).reduce((t, v) => t + (Number(v) || 0), 0);
  const valid = sum(sdWeights) === 100 && sum(dWeights) === 100 && reason.trim();

  return (
    <form
      className={styles.form}
      style={{ gap: 20 }}
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate({
          method: "PATCH",
          url: "/api/admin/scorecard-settings",
          body: {
            ...Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, Number(v)])),
            sdScorecardWeights: asInts(sdWeights),
            distributorScorecardWeights: asInts(dWeights),
            sdCanSeeSubordinateEarnings: showSubordinateEarnings,
            reason: reason.trim(),
          },
        });
      }}
    >
      <div className={styles.grid2}>
        <WeightTable title="Super Distributor scorecard" components={data.sdComponents} weights={sdWeights} onChange={setSdWeights} />
        <WeightTable title="Distributor scorecard" components={data.distributorComponents} weights={dWeights} onChange={setDWeights} />
      </div>
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <h2>Defaults and windows</h2>
        </div>
        <div className={styles.pair}>
          {NUMBERS.map(([k, label, hint]) => (
            <Field key={k} label={label} id={`set-${k}`} hint={hint}>
              <input
                id={`set-${k}`}
                className={styles.input}
                inputMode="decimal"
                value={numbers[k]}
                onChange={(e) => setNumbers((n) => ({ ...n, [k]: e.target.value.replace(/[^\d.]/g, "") }))}
              />
            </Field>
          ))}
        </div>
        {/* P1 step 7: the Super Distributor's Earnings page can list their distributors' own earnings. */}
        <label className={styles.check} style={{ marginTop: 12 }}>
          <input type="checkbox" checked={showSubordinateEarnings} onChange={(e) => setShowSubordinateEarnings(e.target.checked)} />
          Super Distributors can see their distributors&apos; earnings
        </label>
      </section>
      <section className={styles.card}>
        <ReasonField id="settings-reason" value={reason} onChange={setReason} />
        {mutation.error && <div className={styles.error} style={{ marginTop: 12 }}>{mutation.error.message}</div>}
        <div className={styles.headerActions} style={{ marginTop: 12 }}>
          <button type="submit" className={styles.primaryButton} disabled={!valid || mutation.isPending}>
            {mutation.isPending ? "Saving…" : "Save settings"}
          </button>
          {(sum(sdWeights) !== 100 || sum(dWeights) !== 100) && <span className={styles.muted}>Each weight set must add up to 100.</span>}
        </div>
      </section>
    </form>
  );
}
