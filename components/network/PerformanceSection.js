"use client";

// On a Super Distributor's distributor page (P1 step 9): that distributor's performance reviews
// and improvement plans. The Super Distributor writes them; Super_Admin (viewing `as`) only reads.
import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { formatDate, formatMetric, monthLong } from "@/components/network/SdShared";
import { TARGET_METRICS } from "@/lib/network/scorecardConfig";
import styles from "@/components/network/adminNetwork.module.css";

export const OUTCOMES = { exceeds: "Exceeds expectations", meets: "Meets expectations", needs_improvement: "Needs improvement", unsatisfactory: "Unsatisfactory" };
const OUTCOME_COLORS = { exceeds: "#15803d", meets: "#0369a1", needs_improvement: "#a16207", unsatisfactory: "#b91c1c" };
const PLAN_STATUS = { open: "Open", met: "Met", missed: "Missed", closed: "Closed" };
const GOAL_METRICS = ["activationRate", "renewalRate", "leadConversionRate", "revenue", "newPayingRetailers"];

async function call(url, { method = "GET", body, as } = {}) {
  const qs = as ? `${url.includes("?") ? "&" : "?"}superDistributorId=${as}` : "";
  const res = await fetch(`${url}${qs}`, { method, credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

function lastMonths(n) {
  const out = [];
  const now = new Date(Date.now() + 330 * 60 * 1000);
  for (let i = 0; i < n; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function ScorecardSummary({ scorecard }) {
  if (!scorecard) return null;
  return (
    <div className={styles.muted} style={{ fontSize: 13 }}>
      Score {scorecard.score === null ? "not scored" : <strong style={{ color: "#0f172a" }}>{scorecard.score}</strong>}
      {scorecard.components?.length ? " · " : ""}
      {(scorecard.components || [])
        .filter((c) => c.scored)
        .map((c) => `${c.label} ${c.achievement}%`)
        .join(" · ")}
    </div>
  );
}

export function GoalLine({ goal, latest }) {
  const unit = TARGET_METRICS[goal.metric]?.unit;
  const actual = latest?.actuals?.[String(goal._id)];
  return (
    <li>
      {goal.label}
      {goal.target !== null && goal.target !== undefined ? ` — target ${formatMetric(goal.target, unit)}` : ""}
      {actual !== undefined && actual !== null ? ` (now ${formatMetric(actual, unit)})` : ""} · due {formatDate(goal.dueDate)}
      {goal.status !== "open" ? <strong style={{ color: goal.status === "met" ? "#15803d" : "#b91c1c" }}> · {goal.status}</strong> : null}
    </li>
  );
}

export default function PerformanceSection({ distributorId, distributorName, as }) {
  const client = useQueryClient();
  const key = ["sd-performance", distributorId, as || ""];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => call(`/api/super-distributor/network/distributors/${distributorId}/performance`, { as }) });
  const [modal, setModal] = useState(null);
  const mutation = useMutation({
    mutationFn: ({ url, method, body }) => call(url, { method, body }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: key });
      client.invalidateQueries({ queryKey: ["tasks"] });
      setModal(null);
    },
  });
  const close = () => {
    setModal(null);
    mutation.reset();
  };
  const canWrite = !as;
  const openPlan = data?.plans.find((p) => p.status === "open");

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>Reviews and improvement plans</h2>
        {canWrite && (
          <div style={{ display: "flex", gap: 12 }}>
            <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setModal({ kind: "newReview" })}>
              New review
            </button>
            {!openPlan && (
              <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setModal({ kind: "newPlan" })}>
                Set an improvement plan
              </button>
            )}
          </div>
        )}
      </div>
      {error ? (
        <div className={styles.error}>{error.message}</div>
      ) : !data ? (
        <div className={styles.empty}>Loading…</div>
      ) : !data.reviews.length && !data.plans.length ? (
        <div className={styles.empty}>No reviews or plans yet.</div>
      ) : (
        <div style={{ display: "grid", gap: 16 }}>
          {data.plans.map((p) => (
            <div key={p._id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>Improvement plan: {p.title}</strong> · <span style={{ fontWeight: 600, color: p.status === "open" ? "#a16207" : p.status === "met" ? "#15803d" : "#64748b" }}>{PLAN_STATUS[p.status]}</span>
                  <div className={styles.muted}>
                    {formatDate(p.startDate)} – {formatDate(p.endDate)} · check-in every {p.checkInEveryDays} days
                    {p.nextCheckInAt ? ` · next ${formatDate(p.nextCheckInAt)}` : ""}
                    {p.acknowledgedAt ? " · acknowledged" : " · not acknowledged yet"}
                  </div>
                </div>
                {canWrite && p.status === "open" && (
                  <div style={{ display: "flex", gap: 12 }}>
                    <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setModal({ kind: "checkIn", plan: p })}>
                      Record check-in
                    </button>
                    <button type="button" className={styles.linkButton} style={{ color: "#b91c1c" }} onClick={() => setModal({ kind: "closePlan", plan: p })}>
                      Close plan
                    </button>
                  </div>
                )}
              </div>
              {p.reason && <p style={{ margin: "8px 0" }}>{p.reason}</p>}
              <ul style={{ margin: "8px 0", paddingLeft: 18 }}>
                {p.goals.map((g) => (
                  <GoalLine key={g._id} goal={g} latest={p.checkIns[p.checkIns.length - 1]} />
                ))}
              </ul>
              {p.checkIns.length > 0 && (
                <div className={styles.muted}>
                  {p.checkIns
                    .slice()
                    .reverse()
                    .map((c) => (
                      <div key={c._id}>
                        {formatDate(c.at)}
                        {c.progress !== null && c.progress !== undefined ? ` · ${c.progress}%` : ""}: {c.note}
                      </div>
                    ))}
                </div>
              )}
              {p.closeNote && <div className={styles.muted}>Closed: {p.closeNote}</div>}
              {p.distributorComment && <div className={styles.muted}>{distributorName}: “{p.distributorComment}”</div>}
            </div>
          ))}
          {data.reviews.map((r) => (
            <div key={r._id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>Review: {monthLong(r.period)}</strong>
                  {r.outcome && <span style={{ color: OUTCOME_COLORS[r.outcome], fontWeight: 600 }}> · {OUTCOMES[r.outcome]}</span>}
                  <span className={styles.muted}> · {r.status === "draft" ? "draft (only you see it)" : r.status === "shared" ? "shared, not acknowledged yet" : "acknowledged"}</span>
                </div>
                {canWrite && r.status === "draft" && (
                  <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setModal({ kind: "editReview", review: r })}>
                    Edit and share
                  </button>
                )}
              </div>
              <ScorecardSummary scorecard={r.scorecard} />
              {r.strengths && <p style={{ margin: "8px 0 0" }}><strong>Strengths:</strong> {r.strengths}</p>}
              {r.concerns && <p style={{ margin: "4px 0 0" }}><strong>Concerns:</strong> {r.concerns}</p>}
              {r.distributorComment && <div className={styles.muted}>{distributorName}: “{r.distributorComment}”</div>}
            </div>
          ))}
        </div>
      )}

      {modal && <PerformanceModal modal={modal} distributorId={distributorId} reviews={data?.reviews || []} onClose={close} onRun={(req) => mutation.mutate(req)} submitting={mutation.isPending} error={mutation.error?.message} />}
    </section>
  );
}

function PerformanceModal({ modal, distributorId, reviews, onClose, onRun, submitting, error }) {
  const months = lastMonths(6).filter((m) => !reviews.some((r) => r.period === m));
  const r = modal.review;
  const [f, setF] = useState(() => ({
    period: months[1] || months[0] || "",
    strengths: r?.strengths || "",
    concerns: r?.concerns || "",
    outcome: r?.outcome || "",
    title: "",
    reason: "",
    endDate: "",
    checkInEveryDays: "14",
    goals: [{ metric: "activationRate", target: "", label: "", dueDate: "" }],
    note: "",
    progress: "",
    status: "met",
    goalVerdicts: {},
  }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const setGoal = (i, k) => (e) => setF((x) => ({ ...x, goals: x.goals.map((g, j) => (j === i ? { ...g, [k]: e.target.value } : g)) }));
  const base = `/api/super-distributor/network/distributors/${distributorId}/performance`;

  if (modal.kind === "newReview" || modal.kind === "editReview") {
    const editing = modal.kind === "editReview";
    const body = { strengths: f.strengths, concerns: f.concerns, outcome: f.outcome || null };
    return (
      <AdminModal
        title={editing ? `Review: ${monthLong(r.period)}` : "New performance review"}
        onClose={onClose}
        submitLabel={editing ? "Share with the distributor" : "Save draft"}
        submitting={submitting}
        canSubmit={editing ? !!f.outcome && !!(f.strengths.trim() || f.concerns.trim()) : !!f.period}
        error={error}
        onSubmit={() => onRun(editing ? { url: `/api/super-distributor/reviews/${r._id}`, method: "PATCH", body: { action: "share", ...body } } : { url: base, method: "POST", body: { kind: "review", period: f.period, ...body } })}
      >
        {!editing && (
          <Field label="Month" id="rv-month" hint="Its scorecard is copied into the review.">
            <select id="rv-month" className={styles.select} value={f.period} onChange={set("period")}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLong(m)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {editing && <ScorecardSummary scorecard={r.scorecard} />}
        <Field label="Strengths" id="rv-str">
          <textarea id="rv-str" className={styles.input} rows={3} maxLength={3000} value={f.strengths} onChange={set("strengths")} />
        </Field>
        <Field label="Concerns" id="rv-con">
          <textarea id="rv-con" className={styles.input} rows={3} maxLength={3000} value={f.concerns} onChange={set("concerns")} />
        </Field>
        <Field label="Outcome" id="rv-out" hint={editing ? "Once shared, the review is locked." : "You can share it later."}>
          <select id="rv-out" className={styles.select} value={f.outcome} onChange={set("outcome")}>
            <option value="">Choose</option>
            {Object.entries(OUTCOMES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {editing && (
          <button type="button" className={styles.secondaryButton} disabled={submitting} onClick={() => onRun({ url: `/api/super-distributor/reviews/${r._id}`, method: "PATCH", body: { action: "update", refreshScorecard: true, ...body } })}>
            Save draft (and refresh the scorecard)
          </button>
        )}
      </AdminModal>
    );
  }

  if (modal.kind === "newPlan") {
    const goalsOk = f.goals.every((g) => (g.metric === "custom" ? g.label.trim() : Number(g.target) > 0));
    return (
      <AdminModal
        title="Set an improvement plan"
        onClose={onClose}
        submitLabel="Set plan"
        submitting={submitting}
        canSubmit={!!f.title.trim() && !!f.endDate && goalsOk}
        error={error}
        onSubmit={() =>
          onRun({
            url: base,
            method: "POST",
            body: {
              kind: "plan",
              title: f.title,
              reason: f.reason,
              endDate: new Date(`${f.endDate}T23:59:00+05:30`).toISOString(),
              checkInEveryDays: Number(f.checkInEveryDays),
              reviewId: reviews.find((x) => x.status !== "draft")?._id,
              goals: f.goals.map((g) => ({ metric: g.metric, target: g.metric === "custom" ? null : Number(g.target), label: g.label, dueDate: g.dueDate ? new Date(`${g.dueDate}T23:59:00+05:30`).toISOString() : undefined })),
            },
          })
        }
      >
        <Field label="Title" id="pl-title">
          <input id="pl-title" className={styles.input} maxLength={200} placeholder="e.g. Lift campaign activation" value={f.title} onChange={set("title")} />
        </Field>
        <Field label="Why" id="pl-reason">
          <textarea id="pl-reason" className={styles.input} rows={2} maxLength={3000} value={f.reason} onChange={set("reason")} />
        </Field>
        <div className={styles.grid2}>
          <Field label="Ends" id="pl-end">
            <input id="pl-end" type="date" className={styles.input} value={f.endDate} onChange={set("endDate")} />
          </Field>
          <Field label="Check in every" id="pl-every" hint="Each check-in is a task for you.">
            <select id="pl-every" className={styles.select} value={f.checkInEveryDays} onChange={set("checkInEveryDays")}>
              <option value="7">7 days</option>
              <option value="14">14 days</option>
              <option value="30">30 days</option>
            </select>
          </Field>
        </div>
        <div className={styles.label}>Goals</div>
        {f.goals.map((g, i) => (
          <div key={i} className={styles.grid2} style={{ alignItems: "end" }}>
            <select aria-label={`Goal ${i + 1} measure`} className={styles.select} value={g.metric} onChange={setGoal(i, "metric")}>
              {GOAL_METRICS.map((m) => (
                <option key={m} value={m}>
                  {TARGET_METRICS[m].label}
                  {TARGET_METRICS[m].unit === "pct" ? " (%)" : TARGET_METRICS[m].unit === "inr" ? " (₹, a month)" : " (a month)"}
                </option>
              ))}
              <option value="custom">Something else (describe it)</option>
            </select>
            {g.metric === "custom" ? (
              <input aria-label={`Goal ${i + 1}`} className={styles.input} placeholder="Describe the goal" value={g.label} onChange={setGoal(i, "label")} />
            ) : (
              <input aria-label={`Goal ${i + 1} target`} className={styles.input} inputMode="decimal" placeholder="Target" value={g.target} onChange={setGoal(i, "target")} />
            )}
          </div>
        ))}
        {f.goals.length < 10 && (
          <button type="button" className={styles.linkButton} style={{ color: "#4338ca", justifySelf: "start" }} onClick={() => setF((x) => ({ ...x, goals: [...x.goals, { metric: "custom", target: "", label: "", dueDate: "" }] }))}>
            + Add a goal
          </button>
        )}
      </AdminModal>
    );
  }

  if (modal.kind === "checkIn") {
    return (
      <AdminModal
        title={`Check-in: ${modal.plan.title}`}
        onClose={onClose}
        submitLabel="Record check-in"
        submitting={submitting}
        canSubmit={!!f.note.trim()}
        error={error}
        onSubmit={() => onRun({ url: `/api/super-distributor/improvement-plans/${modal.plan._id}`, method: "PATCH", body: { action: "check_in", note: f.note, progress: f.progress === "" ? null : Number(f.progress) } })}
      >
        <Field label="What you discussed" id="ci-note" hint="This month's figures for the measured goals are saved with it.">
          <textarea id="ci-note" className={styles.input} rows={4} maxLength={2000} value={f.note} onChange={set("note")} />
        </Field>
        <Field label="Progress (optional, %)" id="ci-prog">
          <input id="ci-prog" className={styles.input} inputMode="numeric" value={f.progress} onChange={(e) => setF((x) => ({ ...x, progress: e.target.value.replace(/\D/g, "").slice(0, 3) }))} />
        </Field>
      </AdminModal>
    );
  }

  // closePlan
  return (
    <AdminModal
      title={`Close: ${modal.plan.title}`}
      onClose={onClose}
      submitLabel="Close plan"
      danger
      submitting={submitting}
      canSubmit={!!f.note.trim()}
      error={error}
      onSubmit={() => onRun({ url: `/api/super-distributor/improvement-plans/${modal.plan._id}`, method: "PATCH", body: { action: "close", status: f.status, note: f.note, goals: f.goalVerdicts } })}
    >
      <Field label="Outcome" id="cl-status">
        <select id="cl-status" className={styles.select} value={f.status} onChange={set("status")}>
          <option value="met">Met</option>
          <option value="missed">Missed</option>
          <option value="closed">Closed (neither)</option>
        </select>
      </Field>
      {modal.plan.goals.map((g) => (
        <Field key={g._id} label={g.label} id={`cl-${g._id}`}>
          <select id={`cl-${g._id}`} className={styles.select} value={f.goalVerdicts[g._id] || ""} onChange={(e) => setF((x) => ({ ...x, goalVerdicts: { ...x.goalVerdicts, [g._id]: e.target.value || undefined } }))}>
            <option value="">Not decided</option>
            <option value="met">Met</option>
            <option value="missed">Missed</option>
          </select>
        </Field>
      ))}
      <Field label="How it ended" id="cl-note">
        <textarea id="cl-note" className={styles.input} rows={3} maxLength={2000} value={f.note} onChange={set("note")} />
      </Field>
    </AdminModal>
  );
}
