"use client";

// Super Distributor: every retailer in their network, with plan, renewal date and
// campaign counts. Contact details are masked; shopper data is never shown.
// Tabs: All · Awaiting first campaign (paying, no campaign yet) · Renewals (due in 7/15/30
// days) · At risk (paying, no customer activity lately) · Expired (ended, not renewed).
// From Renewals, At risk and Expired the Super Distributor can remind the retailer, or give
// their distributor a follow-up task (lib/services/network/renewalService.js).
import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import AdminModal, { StatusBadge, Field } from "@/components/network/AdminModal";
import { useViewingAs, ReadOnlyBanner, Tabs, formatNumber, formatDate } from "@/components/network/SdShared";
import { useSdRetailersQuery, useSdDistributorsQuery, useSdSalesExecutivesQuery } from "@/hooks/queries/useSdNetworkQuery";
import NewRequestModal from "@/components/approvals/NewRequestModal";
import styles from "@/components/network/adminNetwork.module.css";

const TABS = ["all", "awaiting_first_campaign", "renewals", "at_risk", "expired"];
const GROUP_LABELS = { due_7: "7 days", due_15: "15 days", due_30: "30 days", grace: "In grace", lapsed: "Lapsed" };
const GROUP_COLORS = { due_7: "#b91c1c", due_15: "#c2410c", due_30: "#a16207", grace: "#b91c1c", lapsed: "#64748b" };

async function post(url, body) {
  const res = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

function RenewalCell({ r }) {
  const g = r.renewal?.group;
  if (!g) return formatDate(r.validUntil);
  const days = r.renewal.daysLeft;
  return (
    <>
      <div>{formatDate(r.validUntil)}</div>
      <div style={{ color: GROUP_COLORS[g], fontWeight: 600, fontSize: 12 }}>
        {days > 0 ? `in ${days} day${days === 1 ? "" : "s"}` : g === "grace" ? `ended ${-days} day${days === -1 ? "" : "s"} ago · in grace` : "lapsed"}
      </div>
    </>
  );
}
const PAGE_SIZE = 25;

function RetailersPage() {
  const as = useViewingAs();
  const search = useSearchParams();
  const [tab, setTab] = useState(TABS.includes(search.get("tab")) ? search.get("tab") : "all");
  const [distributorId, setDistributorId] = useState(search.get("distributorId") || "");
  const [salesExecutiveId, setSalesExecutiveId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [requestFor, setRequestFor] = useState(null); // retailer row
  const [followUpFor, setFollowUpFor] = useState(null); // retailer row
  const [notice, setNotice] = useState(null);
  const client = useQueryClient();
  const remind = useMutation({
    mutationFn: (r) => post(`/api/super-distributor/retailers/${r._id}/renewal-reminder`),
    onSuccess: (d) => setNotice(`Reminder sent to ${d.businessName}.`),
    onError: (e) => setNotice(e.message),
  });
  const followUp = useMutation({
    mutationFn: (body) => post("/api/tasks", body),
    onSuccess: (t) => {
      setFollowUpFor(null);
      setNotice(`Task sent: ${t.title}.`);
      client.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const { data, isPending, error, isFetching } = useSdRetailersQuery(
    { tab, distributorId, salesExecutiveId, q: q.trim(), page, limit: PAGE_SIZE },
    as
  );
  const distributors = useSdDistributorsQuery({}, as);
  const executives = useSdSalesExecutivesQuery({ distributorId }, as);
  const reset = (fn) => (value) => {
    fn(value);
    setPage(1);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Retailers</h1>
            <p>Every retailer in your network. Contact details stay masked.</p>
          </div>
        </div>
        <ReadOnlyBanner as={as} />

        <Tabs
          label="Retailers"
          active={tab}
          onChange={reset(setTab)}
          tabs={[
            { id: "all", label: "All", count: data?.counts.all },
            { id: "awaiting_first_campaign", label: "Awaiting first campaign", count: data?.counts.awaiting_first_campaign },
            { id: "renewals", label: "Renewals due", count: data?.counts.renewals },
            { id: "at_risk", label: "At risk", count: data?.counts.at_risk },
            { id: "expired", label: "Expired", count: data?.counts.expired },
          ]}
        />
        {tab === "renewals" && data?.counts.renewalGroups && (
          <p className={styles.muted} style={{ margin: "0 0 12px" }}>
            Ending in 7 days: <strong style={{ color: GROUP_COLORS.due_7 }}>{data.counts.renewalGroups.due_7}</strong> · 8–15 days:{" "}
            <strong style={{ color: GROUP_COLORS.due_15 }}>{data.counts.renewalGroups.due_15}</strong> · 16–30 days:{" "}
            <strong style={{ color: GROUP_COLORS.due_30 }}>{data.counts.renewalGroups.due_30}</strong>. Retailers get reminders at 30, 15 and 7 days.
          </p>
        )}
        {tab === "expired" && data?.counts.renewalGroups && (
          <p className={styles.muted} style={{ margin: "0 0 12px" }}>
            In grace (a renewal now still counts): <strong>{data.counts.renewalGroups.grace}</strong> · Lapsed: <strong>{data.counts.renewalGroups.lapsed}</strong>
          </p>
        )}
        {tab === "at_risk" && (
          <p className={styles.muted} style={{ margin: "0 0 12px" }}>
            Paying retailers that have run a campaign but had no customer scans or Lucky Draw entries lately.
          </p>
        )}
        {notice && (
          <div className={styles.banner} role="status" style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span>{notice}</span>
            <button type="button" className={styles.linkButton} onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <div className={styles.search} style={{ position: "relative" }}>
              <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
              <input
                className={styles.input}
                style={{ paddingLeft: 36 }}
                aria-label="Search retailers"
                placeholder="Search shop name or city"
                value={q}
                onChange={(e) => reset(setQ)(e.target.value)}
              />
            </div>
            <select
              className={`${styles.select} ${styles.filterSelect}`}
              aria-label="Distributor"
              value={distributorId}
              onChange={(e) => {
                reset(setDistributorId)(e.target.value);
                setSalesExecutiveId("");
              }}
            >
              <option value="">All distributors</option>
              {(distributors.data || []).map((d) => (
                <option key={d._id} value={d._id}>
                  {d.companyName || d.name}
                </option>
              ))}
            </select>
            <select
              className={`${styles.select} ${styles.filterSelect}`}
              aria-label="Sales Executive"
              value={salesExecutiveId}
              onChange={(e) => reset(setSalesExecutiveId)(e.target.value)}
            >
              <option value="">All Sales Executives</option>
              {(executives.data || []).map((e) => (
                <option key={e._id} value={e._id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>

          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.retailers.length ? (
            <div className={styles.empty}>
              {tab === "awaiting_first_campaign"
                ? "Every paying retailer has run a campaign."
                : tab === "renewals"
                  ? "No renewals due in the next 30 days."
                  : tab === "at_risk"
                    ? "No paying retailer has gone quiet."
                    : tab === "expired"
                      ? "No plans have ended without a renewal."
                      : "No retailers match."}
            </div>
          ) : (
            <>
              <div className={styles.tableWrap} style={{ opacity: isFetching ? 0.6 : 1 }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Retailer</th>
                      <th>Contact</th>
                      <th>Distributor</th>
                      <th>Plan</th>
                      <th>Valid until</th>
                      <th>Campaigns</th>
                      <th>Status</th>
                      {!as && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.retailers.map((r) => (
                      <tr key={r._id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{r.businessName}</div>
                          <div className={styles.muted}>{r.city || "—"}</div>
                        </td>
                        <td>
                          <div>{r.ownerName}</div>
                          <div className={styles.muted}>{r.phone}</div>
                        </td>
                        <td>
                          <div>{r.distributor?.name || "—"}</div>
                          {r.salesExecutive && <div className={styles.muted}>{r.salesExecutive.name}</div>}
                        </td>
                        <td>
                          {r.plan ? (
                            <>
                              <div>{r.plan}</div>
                              <div className={styles.muted}>{r.paying ? "Paying" : r.subscriptionStatus}</div>
                            </>
                          ) : (
                            <span className={styles.muted}>No plan</span>
                          )}
                        </td>
                        <td>
                          <RenewalCell r={r} />
                        </td>
                        <td>
                          <div className={styles.num}>{r.campaigns.instantWinActive} Instant Win live</div>
                          <div className={styles.muted}>{r.campaigns.luckyDraws} Lucky Draw</div>
                          {tab === "at_risk" && (
                            <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }}>
                              {r.lastCustomerActivityAt ? `Last customer ${formatDate(r.lastCustomerActivityAt)}` : "No customers yet"}
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={r.status} />
                        </td>
                        {!as && (
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            {r.renewal?.group && (
                              <button
                                type="button"
                                className={styles.linkButton}
                                style={{ marginRight: 12 }}
                                disabled={remind.isPending}
                                onClick={() => window.confirm(`Send ${r.businessName} a renewal reminder now (in-app and email)?`) && remind.mutate(r)}
                              >
                                Remind
                              </button>
                            )}
                            {(r.renewal?.group || r.atRisk) && r.distributor && (
                              <button type="button" className={styles.linkButton} style={{ marginRight: 12 }} onClick={() => setFollowUpFor(r)}>
                                Follow up
                              </button>
                            )}
                            <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setRequestFor(r)}>
                              Request
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pager}>
                <span>
                  {formatNumber((data.page - 1) * data.limit + 1)}–{formatNumber(Math.min(data.page * data.limit, data.total))} of{" "}
                  {formatNumber(data.total)}
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className={styles.secondaryButton} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Previous
                  </button>
                  <button type="button" className={styles.secondaryButton} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
      {followUpFor && (
        <FollowUpModal
          retailer={followUpFor}
          renewal={!!followUpFor.renewal?.group}
          submitting={followUp.isPending}
          error={followUp.error?.message}
          onClose={() => {
            setFollowUpFor(null);
            followUp.reset();
          }}
          onSubmit={(body) => followUp.mutate({ ...body, retailerId: followUpFor._id })}
        />
      )}
      {requestFor && (
        <NewRequestModal
          onClose={() => setRequestFor(null)}
          onCreated={() => setRequestFor(null)}
          types={["TRANSFER_RETAILER", "SUSPEND_RETAILER", "RETAILER_EDIT", "SPECIAL_DISCOUNT", "ADD_STORE", "SUBSCRIPTION_CANCEL"]}
          initial={{ payload: { merchantId: String(requestFor._id) } }}
          locked={{ merchantId: requestFor.businessName }}
        />
      )}
    </div>
  );
}

function inDays(n) {
  const d = new Date(Date.now() + n * 24 * 3600 * 1000);
  d.setHours(11, 0, 0, 0);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T11:00`;
}

// A renewal or retention follow-up for the retailer's distributor (they can hand it on).
function FollowUpModal({ retailer, renewal, onClose, onSubmit, submitting, error }) {
  const [dueAt, setDueAt] = useState(() => inDays(renewal ? 2 : 3));
  const [notes, setNotes] = useState("");
  return (
    <AdminModal
      title={`Follow up: ${retailer.businessName}`}
      onClose={onClose}
      submitLabel={`Send to ${retailer.distributor.name}`}
      submitting={submitting}
      canSubmit={!!dueAt}
      error={error}
      onSubmit={() => onSubmit({ kind: renewal ? "renewal" : "activity", dueAt: new Date(dueAt).toISOString(), notes, title: renewal ? "" : `Re-engage: ${retailer.businessName}` })}
    >
      <p className={styles.muted} style={{ margin: 0 }}>
        A task for {retailer.distributor.name}. They can do it or hand it to a Sales Executive.
      </p>
      <Field label="Due" id="fu-due">
        <input id="fu-due" type="datetime-local" className={styles.input} value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
      </Field>
      <Field label="Note (optional)" id="fu-notes">
        <textarea id="fu-notes" className={styles.input} rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={renewal ? "e.g. Offer help setting up the next campaign" : "e.g. Check why scans stopped"} />
      </Field>
    </AdminModal>
  );
}

export default function SuperDistributorRetailersPage() {
  return (
    <Suspense>
      <RetailersPage />
    </Suspense>
  );
}
