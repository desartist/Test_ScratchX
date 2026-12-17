"use client";

// Distributor: the performance reviews its Super Distributor shared and its improvement plans
// (P1 step 9). Read, then acknowledge (once), optionally with a comment.
import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { formatDate, monthLong } from "@/components/network/SdShared";
import { OUTCOMES, ScorecardSummary, GoalLine } from "@/components/network/PerformanceSection";
import styles from "@/components/network/adminNetwork.module.css";

async function call(url, body) {
  const res = await fetch(url, { method: body ? "POST" : "GET", credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

const PLAN_STATUS = { open: "In progress", met: "Met", missed: "Missed", closed: "Closed" };

export default function DistributorPerformancePage() {
  const client = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["my-performance-reviews"], queryFn: () => call("/api/distributor/performance") });
  const [ack, setAck] = useState(null); // { kind, doc }
  const [comment, setComment] = useState("");
  const mutation = useMutation({
    mutationFn: (body) => call("/api/distributor/performance/acknowledge", body),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["my-performance-reviews"] });
      setAck(null);
      setComment("");
    },
  });
  const AckButton = ({ kind, doc }) =>
    doc.acknowledgedAt ? (
      <span className={styles.muted}>Acknowledged {formatDate(doc.acknowledgedAt)}</span>
    ) : (
      <button type="button" className={styles.primaryButton} onClick={() => setAck({ kind, doc })}>
        Acknowledge
      </button>
    );

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Performance reviews</h1>
            <p>Reviews and improvement plans from your Super Distributor.</p>
          </div>
        </div>
        {error && <div className={styles.error}>{error.message}</div>}
        {!data ? (
          !error && <div className={styles.empty}>Loading…</div>
        ) : !data.reviews.length && !data.plans.length ? (
          <div className={styles.card}>
            <div className={styles.empty}>Nothing yet. Your Super Distributor&apos;s reviews and plans will appear here.</div>
          </div>
        ) : (
          <>
            {data.plans.map((p) => (
              <section key={p._id} className={styles.card}>
                <div className={styles.cardHead}>
                  <h2>Improvement plan: {p.title}</h2>
                  <AckButton kind="plan" doc={p} />
                </div>
                <div className={styles.muted}>
                  {PLAN_STATUS[p.status]} · {formatDate(p.startDate)} – {formatDate(p.endDate)}
                  {p.nextCheckInAt ? ` · next check-in ${formatDate(p.nextCheckInAt)}` : ""}
                </div>
                {p.reason && <p>{p.reason}</p>}
                <ul style={{ paddingLeft: 18 }}>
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
                          Check-in {formatDate(c.at)}: {c.note}
                        </div>
                      ))}
                  </div>
                )}
                {p.closeNote && <p className={styles.muted}>Closed: {p.closeNote}</p>}
              </section>
            ))}
            {data.reviews.map((r) => (
              <section key={r._id} className={styles.card}>
                <div className={styles.cardHead}>
                  <h2>
                    Review: {monthLong(r.period)}
                    {r.outcome ? ` · ${OUTCOMES[r.outcome]}` : ""}
                  </h2>
                  <AckButton kind="review" doc={r} />
                </div>
                <ScorecardSummary scorecard={r.scorecard} />
                {r.strengths && (
                  <p>
                    <strong>Strengths:</strong> {r.strengths}
                  </p>
                )}
                {r.concerns && (
                  <p>
                    <strong>Concerns:</strong> {r.concerns}
                  </p>
                )}
                {r.distributorComment && <p className={styles.muted}>Your comment: {r.distributorComment}</p>}
              </section>
            ))}
          </>
        )}
      </div>
      {ack && (
        <AdminModal
          title={ack.kind === "review" ? `Acknowledge the ${monthLong(ack.doc.period)} review` : `Acknowledge: ${ack.doc.title}`}
          onClose={() => setAck(null)}
          submitLabel="Acknowledge"
          submitting={mutation.isPending}
          error={mutation.error?.message}
          onSubmit={() => mutation.mutate({ kind: ack.kind, id: ack.doc._id, comment })}
        >
          <p className={styles.muted} style={{ margin: 0 }}>
            This tells your Super Distributor you have read it. It doesn&apos;t mean you agree with everything; say so below if you don&apos;t.
          </p>
          <Field label="Comment (optional)" id="ack-comment">
            <textarea id="ack-comment" className={styles.input} rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
        </AdminModal>
      )}
    </div>
  );
}
