"use client";

// Super Distributor: the network's leads. The acquisition funnel (how many leads reached each
// stage), new paying retailers per month, and every lead (contacts masked). A Super Distributor
// can add a lead for one of their distributors, or move a lead between them.
import React, { Suspense, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { useViewingAs, ReadOnlyBanner, Tabs, formatNumber, formatDate, formatINR, monthLabel } from "@/components/network/SdShared";
import { useSdLeadsQuery, useSdLeadFunnelQuery, useSdDistributorsQuery } from "@/hooks/queries/useSdNetworkQuery";
import { STATUS_COLORS, LEAD_STATUSES } from "@/lib/leadDisplay";
import styles from "@/components/network/adminNetwork.module.css";

const PAGE_SIZE = 25;

async function send(method, url, body) {
  const res = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

function LeadsPage() {
  const as = useViewingAs();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [distributorId, setDistributorId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState(null);
  const funnel = useSdLeadFunnelQuery(as);
  const { data, error, isPending, isFetching } = useSdLeadsQuery({ status, distributorId, q: q.trim(), page, limit: PAGE_SIZE }, as);
  const distributors = useSdDistributorsQuery({}, as);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sd-network"] });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const maxReached = Math.max(1, ...(funnel.data?.stages || []).map((s) => s.reached));
  const maxNew = Math.max(1, ...(funnel.data?.newPayingByMonth || []).map((m) => m.count));

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Leads</h1>
            <p>Your network&apos;s pipeline, from new lead to an active retailer</p>
          </div>
          {!as && (
            <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
              <Plus size={16} /> New lead
            </button>
          )}
        </div>
        <ReadOnlyBanner as={as} />

        <div className={styles.grid2}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Acquisition funnel</h2>
              {funnel.data && <span className={styles.muted}>{formatNumber(funnel.data.total)} leads · {formatNumber(funnel.data.lost)} lost</span>}
            </div>
            <div className={styles.pipeline}>
              {(funnel.data?.stages || []).map((s) => (
                <div key={s.stage} className={styles.pipelineRow}>
                  <span>{s.stage}</span>
                  <div className={styles.pipelineBar}>
                    <div className={styles.pipelineFill} style={{ width: `${(s.reached / maxReached) * 100}%`, background: STATUS_COLORS[s.stage] }} />
                  </div>
                  <span className={styles.num} style={{ textAlign: "right" }} title={`${s.at} at this stage now`}>
                    {formatNumber(s.reached)}
                  </span>
                </div>
              ))}
            </div>
            <p className={styles.hint} style={{ marginTop: 10 }}>Each bar counts leads that reached that stage or went further.</p>
          </section>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>New paying retailers</h2>
              <span className={styles.muted}>Last 6 months</span>
            </div>
            <div className={styles.pipeline}>
              {(funnel.data?.newPayingByMonth || []).map((m) => (
                <div key={m.month} className={styles.pipelineRow}>
                  <span>{monthLabel(m.month)}</span>
                  <div className={styles.pipelineBar}>
                    <div className={styles.pipelineFill} style={{ width: `${(m.count / maxNew) * 100}%` }} />
                  </div>
                  <span className={styles.num} style={{ textAlign: "right" }}>
                    {formatNumber(m.count)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <Tabs
          label="Stage"
          active={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          tabs={[{ id: "", label: "All" }, { id: "open", label: "Open" }, ...LEAD_STATUSES.map((s) => ({ id: s, label: s }))]}
        />

        <section className={styles.card}>
          <div className={styles.toolbar} style={{ marginBottom: 12 }}>
            <div className={styles.search} style={{ position: "relative" }}>
              <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
              <input
                className={styles.input}
                style={{ paddingLeft: 36 }}
                aria-label="Search leads"
                placeholder="Search business or city"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <select
              className={`${styles.select} ${styles.filterSelect}`}
              aria-label="Distributor"
              value={distributorId}
              onChange={(e) => {
                setDistributorId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All distributors</option>
              {(distributors.data || []).map((d) => (
                <option key={d._id} value={d._id}>
                  {d.companyName || d.name}
                </option>
              ))}
            </select>
          </div>

          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.leads.length ? (
            <div className={styles.empty}>No leads here.</div>
          ) : (
            <>
              <div className={styles.tableWrap} style={{ opacity: isFetching ? 0.6 : 1 }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Lead</th>
                      <th>Contact</th>
                      <th>Distributor</th>
                      <th>Stage</th>
                      <th>Next follow-up</th>
                      <th>Added</th>
                      {!as && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.leads.map((l) => (
                      <tr key={l._id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{l.businessName}</div>
                          <div className={styles.muted}>{[l.businessCategory, l.city].filter(Boolean).join(" · ") || "—"}</div>
                        </td>
                        <td>
                          <div>{l.ownerName}</div>
                          <div className={styles.muted}>{l.phone}</div>
                        </td>
                        <td>
                          <div>{l.distributor?.name}</div>
                          {l.salesExecutive && <div className={styles.muted}>{l.salesExecutive.name}</div>}
                        </td>
                        <td>
                          <span className={styles.badge} style={{ background: `${STATUS_COLORS[l.status]}1f`, color: STATUS_COLORS[l.status], textTransform: "none" }}>
                            {l.status}
                          </span>
                        </td>
                        <td>{formatDate(l.nextFollowUpDate)}</td>
                        <td>{formatDate(l.createdAt)}</td>
                        {!as && (
                          <td style={{ textAlign: "right" }}>
                            {!["Converted", "Activated"].includes(l.status) && (
                              <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setMoving(l)}>
                                Move
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {pages > 1 && (
                <div className={styles.pager}>
                  <span>
                    Page {page} of {pages}
                  </span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className={styles.secondaryButton} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                      Previous
                    </button>
                    <button type="button" className={styles.secondaryButton} disabled={page >= pages} onClick={() => setPage(page + 1)}>
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {creating && <NewLeadModal distributors={distributors.data || []} onClose={() => setCreating(false)} onDone={refresh} />}
      {moving && <MoveLeadModal lead={moving} distributors={distributors.data || []} onClose={() => setMoving(null)} onDone={refresh} />}
    </div>
  );
}

function NewLeadModal({ distributors, onClose, onDone }) {
  const [form, setForm] = useState({ distributorId: "", businessName: "", ownerName: "", phone: "", city: "", pincode: "", businessCategory: "", estimatedValue: "" });
  const [state, setState] = useState({ saving: false, error: null });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const ready = form.distributorId && form.businessName.trim() && form.ownerName.trim() && form.phone.trim();
  return (
    <AdminModal
      title="New lead for a distributor"
      submitLabel="Add lead"
      onClose={onClose}
      canSubmit={!!ready}
      submitting={state.saving}
      error={state.error}
      onSubmit={async () => {
        setState({ saving: true, error: null });
        try {
          await send("POST", "/api/super-distributor/leads", form);
          onDone();
          onClose();
        } catch (e) {
          setState({ saving: false, error: e.message });
        }
      }}
    >
      <Field label="Give it to" id="nl-dist">
        <select id="nl-dist" className={styles.select} value={form.distributorId} onChange={set("distributorId")}>
          <option value="">Choose a distributor</option>
          {distributors
            .filter((d) => d.status === "active")
            .map((d) => (
              <option key={d._id} value={d._id}>
                {d.companyName || d.name}
              </option>
            ))}
        </select>
      </Field>
      <div className={styles.pair}>
        <Field label="Business name" id="nl-biz">
          <input id="nl-biz" className={styles.input} value={form.businessName} onChange={set("businessName")} autoFocus />
        </Field>
        <Field label="Category" id="nl-cat">
          <input id="nl-cat" className={styles.input} value={form.businessCategory} onChange={set("businessCategory")} />
        </Field>
      </div>
      <div className={styles.pair}>
        <Field label="Owner name" id="nl-owner">
          <input id="nl-owner" className={styles.input} value={form.ownerName} onChange={set("ownerName")} />
        </Field>
        <Field label="Phone" id="nl-phone">
          <input id="nl-phone" className={styles.input} inputMode="tel" value={form.phone} onChange={set("phone")} />
        </Field>
      </div>
      <div className={styles.pair}>
        <Field label="City" id="nl-city">
          <input id="nl-city" className={styles.input} value={form.city} onChange={set("city")} />
        </Field>
        <Field label="Pincode" id="nl-pin">
          <input id="nl-pin" className={styles.input} inputMode="numeric" maxLength={6} value={form.pincode} onChange={set("pincode")} />
        </Field>
      </div>
      <Field label="Estimated value (₹ a year, optional)" id="nl-val" hint={form.estimatedValue ? formatINR(Number(form.estimatedValue)) : "Used for the revenue forecast."}>
        <input id="nl-val" className={styles.input} inputMode="numeric" value={form.estimatedValue} onChange={(e) => setForm((f) => ({ ...f, estimatedValue: e.target.value.replace(/\D/g, "") }))} />
      </Field>
    </AdminModal>
  );
}

function MoveLeadModal({ lead, distributors, onClose, onDone }) {
  const [to, setTo] = useState("");
  const [state, setState] = useState({ saving: false, error: null });
  const options = distributors.filter((d) => d.status === "active" && String(d._id) !== String(lead.distributor?._id));
  return (
    <AdminModal
      title={`Move ${lead.businessName}`}
      submitLabel="Move lead"
      onClose={onClose}
      canSubmit={!!to}
      submitting={state.saving}
      error={state.error}
      onSubmit={async () => {
        setState({ saving: true, error: null });
        try {
          await send("PATCH", `/api/super-distributor/leads/${lead._id}`, { distributorId: to });
          onDone();
          onClose();
        } catch (e) {
          setState({ saving: false, error: e.message });
        }
      }}
    >
      <p className={styles.hint}>Now with {lead.distributor?.name}. Its Sales Executive is cleared; the new distributor assigns one.</p>
      <Field label="Move to" id="ml-to">
        <select id="ml-to" className={styles.select} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose a distributor</option>
          {options.map((d) => (
            <option key={d._id} value={d._id}>
              {d.companyName || d.name}
            </option>
          ))}
        </select>
      </Field>
    </AdminModal>
  );
}

export default function SuperDistributorLeadsPage() {
  return (
    <Suspense>
      <LeadsPage />
    </Suspense>
  );
}
