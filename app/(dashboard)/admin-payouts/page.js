"use client";

// ScratchX: commission approval, payouts and payout bank details (docs/super-distributor.md,
// P1 step 8). Payouts RECORD transfers made outside the app (bank / UPI); nothing here sends money.
//  - Approve commission: earners with pending lines → approve (all, or up to a month).
//  - Ready to pay: approved commission no payout holds yet → build a draft payout.
//  - Payouts: draft → sent for approval → approved (needs verified details; pick bank or UPI)
//    → sending → completed (enter the UTR / UPI reference) · failed → retry · cancel.
//  - Bank details: verify what earners entered in Settings before paying into it.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import AdminModal, { Field } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import { Tabs, formatNumber } from "@/components/network/SdShared";
import { useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const inr = (n) => `${n < 0 ? "−" : ""}₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n || 0))}`;
const when = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");
const ROLE = { Distributor: "Distributor", Super_Distributor: "Super Distributor" };
const STATUS = { draft: "Draft", pending_approval: "Waiting for approval", approved: "Approved", processing: "Sending", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };
const STATUS_COLORS = { draft: "#64748b", pending_approval: "#a16207", approved: "#4338ca", processing: "#0369a1", completed: "#15803d", failed: "#b91c1c", cancelled: "#64748b" };
// What can be done next from each status.
const NEXT = {
  draft: [["submit", "Send for approval"], ["cancel", "Cancel"]],
  pending_approval: [["approve", "Approve"], ["cancel", "Reject"]],
  approved: [["process", "Mark as sending"], ["cancel", "Cancel"]],
  processing: [["complete", "Mark completed"], ["fail", "Mark failed"]],
  failed: [["process", "Retry"], ["cancel", "Cancel"]],
};

async function get(url) {
  const res = await fetch(url, { credentials: "include" });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Failed to load");
  return json.data;
}

function BankBadge({ bank }) {
  if (!bank.hasDetails) return <span style={{ color: "#b91c1c", fontWeight: 600 }}>No details</span>;
  return bank.verified ? <span style={{ color: "#15803d", fontWeight: 600 }}>Verified</span> : <span style={{ color: "#a16207", fontWeight: 600 }}>Not verified</span>;
}

export default function AdminPayoutsPage() {
  const [tab, setTab] = useState("approve");
  const [payoutStatus, setPayoutStatus] = useState("all");
  const [action, setAction] = useState(null); // { kind, ... }
  const mutation = useAdminNetworkMutation();

  const queue = useQuery({ queryKey: ["admin-network", "commission-queue", tab], queryFn: () => get(`/api/admin/commissions?status=${tab === "ready" ? "ready" : "pending"}`), enabled: tab === "approve" || tab === "ready" });
  const payouts = useQuery({ queryKey: ["admin-network", "payouts", payoutStatus], queryFn: () => get(`/api/admin/payouts?status=${payoutStatus}`), enabled: tab === "payouts" });
  const banks = useQuery({ queryKey: ["admin-network", "payout-banks"], queryFn: () => get("/api/admin/payouts/bank-details"), enabled: tab === "banks" });

  const close = () => {
    setAction(null);
    mutation.reset();
  };
  const run = (req) => mutation.mutate(req, { onSuccess: close });

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Commission and payouts</h1>
            <p>Approve commission, then record the transfers you make by bank or UPI. Nothing here moves money.</p>
          </div>
        </div>
        <Tabs
          label="Payouts"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "approve", label: "Approve commission" },
            { id: "ready", label: "Ready to pay" },
            { id: "payouts", label: "Payouts" },
            { id: "banks", label: "Bank details" },
          ]}
        />

        {(tab === "approve" || tab === "ready") && (
          <section className={styles.card}>
            {queue.error ? (
              <div className={styles.error}>{queue.error.message}</div>
            ) : !queue.data ? (
              <div className={styles.empty}>Loading…</div>
            ) : !queue.data.earners.length ? (
              <div className={styles.empty}>{tab === "approve" ? "No commission is waiting for approval." : "No approved commission is waiting to be paid."}</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table} style={{ minWidth: 760 }}>
                  <thead>
                    <tr>
                      <th>Earner</th>
                      <th style={{ textAlign: "right" }}>Pending</th>
                      <th style={{ textAlign: "right" }}>Ready to pay</th>
                      <th style={{ textAlign: "right" }}>Paid</th>
                      <th>Payout details</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {queue.data.earners.map((e) => (
                      <tr key={e._id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{e.name}</div>
                          <div className={styles.muted}>{ROLE[e.role]}</div>
                        </td>
                        <td className={styles.num} style={{ textAlign: "right" }}>
                          {inr(e.pending.total)}
                          <div className={styles.muted}>{formatNumber(e.pending.count)} lines</div>
                        </td>
                        <td className={styles.num} style={{ textAlign: "right" }}>
                          {inr(e.readyToPay.total)}
                        </td>
                        <td className={styles.num} style={{ textAlign: "right" }}>
                          {inr(e.paid.total)}
                        </td>
                        <td>
                          <BankBadge bank={e.bank} />
                        </td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {tab === "approve" ? (
                            <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setAction({ kind: "approveCommission", earner: e })}>
                              Approve
                            </button>
                          ) : (
                            <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setAction({ kind: "build", earner: e })}>
                              Build payout
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === "payouts" && (
          <section className={styles.card}>
            <div className={styles.toolbar} style={{ marginBottom: 12 }}>
              <select className={`${styles.select} ${styles.filterSelect}`} aria-label="Status" value={payoutStatus} onChange={(e) => setPayoutStatus(e.target.value)}>
                <option value="all">All payouts</option>
                {Object.entries(STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                    {payouts.data?.counts?.[k] ? ` (${payouts.data.counts[k]})` : ""}
                  </option>
                ))}
              </select>
            </div>
            {payouts.error ? (
              <div className={styles.error}>{payouts.error.message}</div>
            ) : !payouts.data ? (
              <div className={styles.empty}>Loading…</div>
            ) : !payouts.data.payouts.length ? (
              <div className={styles.empty}>No payouts here. Build one from &quot;Ready to pay&quot;.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table} style={{ minWidth: 820 }}>
                  <thead>
                    <tr>
                      <th>Payout</th>
                      <th>Earner</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th>Status</th>
                      <th>Reference</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {payouts.data.payouts.map((p) => (
                      <tr key={p._id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{p.payoutId}</div>
                          <div className={styles.muted}>
                            {when(p.createdAt)} · {formatNumber(p.commissionCount)} lines{p.upToPeriod ? ` up to ${p.upToPeriod}` : ""}
                          </div>
                        </td>
                        <td>
                          <div>{p.earnerName}</div>
                          <div className={styles.muted}>{ROLE[p.earnerRole]}</div>
                        </td>
                        <td className={styles.num} style={{ textAlign: "right", fontWeight: 600 }}>
                          {inr(p.payoutAmount)}
                          {(p.reversals || p.adjustments) ? <div className={styles.muted}>{inr(p.totalCommissions)} earned, {inr((p.reversals || 0) + (p.adjustments || 0))} corrections</div> : null}
                        </td>
                        <td style={{ color: STATUS_COLORS[p.status], fontWeight: 600 }}>
                          {STATUS[p.status]}
                          {p.failureReason && p.status === "failed" ? <div className={styles.muted}>{p.failureReason}</div> : null}
                        </td>
                        <td>
                          {p.utrNumber || (p.paymentMethod ? (p.paymentMethod === "upi" ? `UPI ${p.bankDetails?.upiId || ""}` : `Bank ${p.bankDetails?.bankName || ""} ••••${String(p.bankDetails?.accountNumber || "").slice(-4)}`) : "—")}
                        </td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {(NEXT[p.status] || []).map(([act, label]) => (
                            <button
                              key={act}
                              type="button"
                              className={styles.linkButton}
                              style={{ marginLeft: 12, color: act === "cancel" || act === "fail" ? "#b91c1c" : "#4338ca" }}
                              onClick={() => setAction({ kind: "move", payout: p, act, label })}
                            >
                              {label}
                            </button>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === "banks" && (
          <section className={styles.card}>
            {banks.error ? (
              <div className={styles.error}>{banks.error.message}</div>
            ) : !banks.data ? (
              <div className={styles.empty}>Loading…</div>
            ) : !banks.data.accounts.length ? (
              <div className={styles.empty}>No distributor or Super Distributor has added payout details yet.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table} style={{ minWidth: 820 }}>
                  <thead>
                    <tr>
                      <th>Earner</th>
                      <th>Bank account</th>
                      <th>UPI</th>
                      <th>Status</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {banks.data.accounts.map((a) => (
                      <tr key={a._id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{a.name}</div>
                          <div className={styles.muted}>
                            {ROLE[a.role]} · {a.email}
                          </div>
                        </td>
                        <td>
                          {a.paymentDetails?.accountNumber ? (
                            <>
                              <div>
                                {a.paymentDetails.accountHolderName || "—"} · {a.paymentDetails.accountNumber}
                              </div>
                              <div className={styles.muted}>
                                {a.paymentDetails.ifscCode}
                                {a.paymentDetails.bankName ? ` · ${a.paymentDetails.bankName}` : ""}
                              </div>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{a.paymentDetails?.upiId || "—"}</td>
                        <td>
                          {a.paymentDetails?.verified ? (
                            <span style={{ color: "#15803d", fontWeight: 600 }}>Verified {when(a.paymentDetails.verifiedAt)}</span>
                          ) : (
                            <span style={{ color: "#a16207", fontWeight: 600 }}>Not verified</span>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button type="button" className={styles.linkButton} style={{ color: a.paymentDetails?.verified ? "#b91c1c" : "#4338ca" }} onClick={() => setAction({ kind: "bank", account: a, verified: !a.paymentDetails?.verified })}>
                            {a.paymentDetails?.verified ? "Unverify" : "Verify"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {action && <ActionModal action={action} onClose={close} onRun={run} submitting={mutation.isPending} error={mutation.error?.message} />}
    </div>
  );
}

function ActionModal({ action, onClose, onRun, submitting, error }) {
  const [reason, setReason] = useState("");
  const [upToPeriod, setUpToPeriod] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [utrNumber, setUtrNumber] = useState("");
  const a = action;
  const periodOk = !upToPeriod || /^\d{4}-(0[1-9]|1[0-2])$/.test(upToPeriod);

  let title;
  let submitLabel;
  let body;
  let request;
  let ready = !!reason.trim();
  if (a.kind === "approveCommission") {
    title = `Approve commission: ${a.earner.name}`;
    submitLabel = "Approve";
    body = <p className={styles.muted}>{inr(a.earner.pending.total)} across {a.earner.pending.count} lines is waiting. Approved commission can go into a payout.</p>;
    request = { method: "POST", url: "/api/admin/commissions/approve", body: { earnerId: a.earner._id, upToPeriod: upToPeriod || undefined, reason } };
    ready = ready && periodOk;
  } else if (a.kind === "build") {
    title = `Build payout: ${a.earner.name}`;
    submitLabel = "Build draft";
    body = (
      <p className={styles.muted}>
        {inr(a.earner.readyToPay.total)} of approved commission is ready. The draft holds those lines so no other payout can include them.
        {a.earner.bank.verified ? "" : " Their payout details aren't verified yet: you can build the draft, but not approve it."}
      </p>
    );
    request = { method: "POST", url: "/api/admin/payouts", body: { earnerId: a.earner._id, upToPeriod: upToPeriod || undefined, reason } };
    ready = ready && periodOk;
  } else if (a.kind === "move") {
    title = `${a.label}: ${a.payout.payoutId} (${inr(a.payout.payoutAmount)})`;
    submitLabel = a.label;
    request = { method: "PATCH", url: `/api/admin/payouts/${a.payout._id}`, body: { action: a.act, reason, paymentMethod: a.act === "approve" ? paymentMethod : undefined, utrNumber: a.act === "complete" ? utrNumber : undefined } };
    if (a.act === "approve") {
      body = (
        <Field label="Pay by" id="po-method" hint="Their verified details are copied onto the payout.">
          <select id="po-method" className={styles.select} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
            <option value="bank_transfer">Bank transfer</option>
            <option value="upi">UPI</option>
          </select>
        </Field>
      );
    }
    if (a.act === "process") body = <p className={styles.muted}>Use this once you have started the transfer from the bank or UPI app.</p>;
    if (a.act === "complete") {
      body = (
        <Field label="Bank (UTR) or UPI reference" id="po-utr" hint="Marks every commission line in this payout as paid.">
          <input id="po-utr" className={styles.input} value={utrNumber} onChange={(e) => setUtrNumber(e.target.value.trim())} />
        </Field>
      );
      ready = ready && utrNumber.length >= 6;
    }
    if (a.act === "cancel") body = <p className={styles.muted}>The commission lines go back to &quot;ready to pay&quot;.</p>;
  } else if (a.kind === "bank") {
    title = `${a.verified ? "Verify" : "Unverify"} payout details: ${a.account.name}`;
    submitLabel = a.verified ? "Mark verified" : "Mark unverified";
    body = <p className={styles.muted}>{a.verified ? "Check the account holder name and number with the earner (for example a cancelled cheque) first." : "Payouts can't be approved until they are verified again."}</p>;
    request = { method: "POST", url: "/api/admin/payouts/bank-details", body: { accountId: a.account._id, verified: a.verified, reason } };
  }

  return (
    <AdminModal title={title} onClose={onClose} submitLabel={submitLabel} submitting={submitting} canSubmit={ready} error={error} danger={a.act === "cancel" || a.act === "fail" || (a.kind === "bank" && !a.verified)} onSubmit={() => onRun(request)}>
      {body}
      {(a.kind === "approveCommission" || a.kind === "build") && (
        <Field label="Up to month (optional)" id="po-period" hint="YYYY-MM. Leave empty for everything.">
          <input id="po-period" className={styles.input} placeholder="2026-12" value={upToPeriod} onChange={(e) => setUpToPeriod(e.target.value.trim())} />
        </Field>
      )}
      <ReasonField id="po-reason" value={reason} onChange={setReason} />
    </AdminModal>
  );
}
