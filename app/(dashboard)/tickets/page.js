"use client";

// Support tickets for Distributors, Sales Executives and Super Distributors
// (docs/super-distributor.md, P1 step 6). Retailers keep /support.
//  - Mine: tickets I raised. A Distributor's or Sales Executive's ticket goes to their Super
//    Distributor first; theirs go straight to ScratchX.
//  - My team (Distributor): mine and my Sales Executives'.
//  - Network (Super Distributor): every ticket in my network. I reply, add internal notes,
//    resolve it here, escalate it to ScratchX, or ask ScratchX to change its priority.
import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { Tabs, Tile, formatNumber } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

const CATEGORIES = ["Campaign", "Payment", "Subscription", "QR", "Scratch", "Account", "Technical", "Other"];
const PRIORITIES = ["Critical", "High", "Medium", "Low"];
const ROLE_LABELS = { Merchant: "Retailer", Distributor: "Distributor", Sales_Executive: "Sales Executive", Super_Distributor: "Super Distributor", Super_Admin: "ScratchX" };
const PRIORITY_COLORS = { Critical: "#b91c1c", High: "#c2410c", Medium: "#a16207", Low: "#64748b" };

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api/support-tickets${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json;
}

const when = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");
const who = (a) => a?.profile?.companyName || a?.name || a?.email || "—";

function Where({ t }) {
  if (["Resolved", "Closed"].includes(t.status)) return <span className={styles.muted}>{t.status}</span>;
  if (t.level === "network") return <span style={{ color: "#4338ca", fontWeight: 600 }}>With the Super Distributor</span>;
  return <span style={{ color: t.escalatedAt ? "#b91c1c" : "#0f172a", fontWeight: 600 }}>{t.escalatedAt ? `Escalated to ScratchX (${t.escalationType})` : "With ScratchX"}</span>;
}

function TicketsScreen() {
  const { account } = useAuthContext();
  const role = account?.role;
  const search = useSearchParams();
  const views = [
    ...(role === "Super_Distributor" ? [{ id: "network", label: "Network" }] : []),
    { id: "mine", label: role === "Super_Distributor" ? "Raised by me" : "Mine" },
    ...(role === "Distributor" ? [{ id: "team", label: "My team" }] : []),
  ];
  const [view, setView] = useState(views[0].id);
  const [status, setStatus] = useState("open");
  const [openId, setOpenId] = useState(search.get("id"));
  const [creating, setCreating] = useState(false);
  const client = useQueryClient();

  const { data, error, isPending } = useQuery({
    queryKey: ["tickets", view, status],
    queryFn: () => api(`?${new URLSearchParams({ view, status, limit: "50" })}`),
    placeholderData: keepPreviousData,
    enabled: !!role,
  });
  const create = useMutation({
    mutationFn: (body) => api("", { method: "POST", body }),
    onSuccess: () => {
      setCreating(false);
      client.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
  const m = data?.metrics;

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Support tickets</h1>
            <p>
              {role === "Super_Distributor"
                ? "Your network’s tickets come to you first. Resolve them here or escalate them to ScratchX."
                : role === "Distributor" || role === "Sales_Executive"
                  ? "Your tickets go to your Super Distributor first, who resolves them or takes them to ScratchX."
                  : "Raise a ticket with ScratchX."}
            </p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
              <Plus size={16} /> New ticket
            </button>
          </div>
        </div>

        {view === "network" && m && (
          <div className={styles.tiles}>
            <Tile value={formatNumber(data.counts.pendingAtNetwork)} label="Open, with you" />
            <Tile value={formatNumber(data.counts.escalatedOpen)} label="Open, escalated to ScratchX" />
            <Tile value={m.resolvedWithoutScratchXRate === null ? "—" : `${m.resolvedWithoutScratchXRate}%`} label={`Resolved without ScratchX (${formatNumber(m.resolved)} resolved this month)`} />
            <Tile value={m.escalationsWithinSlaRate === null ? "—" : `${m.escalationsWithinSlaRate}%`} label={`Escalations resolved within ${m.slaHours} h`} />
            <Tile value={m.medianResolutionHours === null ? "—" : `${m.medianResolutionHours} h`} label="Typical time to resolve" />
          </div>
        )}

        {views.length > 1 && <Tabs label="Whose tickets" active={view} onChange={setView} tabs={views} />}
        <Tabs
          label="Status"
          active={status}
          onChange={setStatus}
          tabs={[
            { id: "open", label: "Open", count: data?.counts.open },
            { id: "closed", label: "Resolved", count: data?.counts.closed },
            { id: "all", label: "All" },
          ]}
        />

        <section className={styles.card}>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.tickets.length ? (
            <div className={styles.empty}>{status === "open" ? "No open tickets." : "Nothing here yet."}</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table} style={{ minWidth: 640 }}>
                <thead>
                  <tr>
                    <th>Ticket</th>
                    {view !== "mine" && <th>Raised by</th>}
                    <th>Priority</th>
                    <th>Where it is</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tickets.map((t) => (
                    <tr key={t._id} className={styles.rowLink} onClick={() => setOpenId(t._id)} style={{ cursor: "pointer" }}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{t.subject}</div>
                        <div className={styles.muted}>{t.category}</div>
                      </td>
                      {view !== "mine" && (
                        <td>
                          <div>{who(t.requesterId)}</div>
                          <div className={styles.muted}>{ROLE_LABELS[t.requesterRole]}</div>
                        </td>
                      )}
                      <td style={{ color: PRIORITY_COLORS[t.priority], fontWeight: 600 }}>
                        {t.priority}
                        {t.priorityChangeRequested?.status === "pending" && <div className={styles.muted}>→ {t.priorityChangeRequested.to} asked</div>}
                      </td>
                      <td>
                        <Where t={t} />
                      </td>
                      <td>{when(t.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {creating && <NewTicketModal onClose={() => setCreating(false)} onSubmit={(b) => create.mutate(b)} submitting={create.isPending} error={create.error?.message} />}
      {openId && <TicketModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function NewTicketModal({ onClose, onSubmit, submitting, error }) {
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Campaign");
  const [priority, setPriority] = useState("Medium");
  return (
    <AdminModal
      title="New support ticket"
      onClose={onClose}
      submitLabel="Raise ticket"
      submitting={submitting}
      canSubmit={!!subject.trim() && !!description.trim()}
      error={error}
      onSubmit={() => onSubmit({ subject, description, category, priority })}
    >
      <Field label="Subject" id="t-subject">
        <input id="t-subject" className={styles.input} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label="What’s wrong" id="t-desc" hint="Include the retailer, campaign or payment it is about.">
        <textarea id="t-desc" className={styles.input} rows={5} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className={styles.grid2}>
        <Field label="Category" id="t-cat">
          <select id="t-cat" className={styles.select} value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Priority" id="t-pri">
          <select id="t-pri" className={styles.select} value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
      </div>
    </AdminModal>
  );
}

// The thread, a reply box, and the actions this viewer has.
function TicketModal({ id, onClose }) {
  const client = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["ticket", id], queryFn: () => api(`/${id}`).then((r) => r.ticket) });
  const [message, setMessage] = useState("");
  const [internal, setInternal] = useState(false);
  const [panel, setPanel] = useState(null); // resolve | escalate | priority
  const [form, setForm] = useState({});
  const act = useMutation({
    mutationFn: (body) => api(`/${id}`, { method: "PATCH", body }),
    onSuccess: (r) => {
      client.setQueryData(["ticket", id], r.ticket);
      client.invalidateQueries({ queryKey: ["tickets"] });
      setMessage("");
      setPanel(null);
      setForm({});
    },
  });
  const t = data;
  const isSd = t?.viewer === "network";
  const isRequester = t?.viewer === "requester";
  const open = t && !["Resolved", "Closed"].includes(t.status);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <AdminModal
      title={t ? t.subject : "Ticket"}
      onClose={onClose}
      submitLabel={open ? (internal ? "Add note" : "Send reply") : "Close"}
      submitting={act.isPending}
      canSubmit={!open || !!message.trim()}
      error={error?.message || act.error?.message}
      onSubmit={() => (open ? act.mutate({ action: "reply", message, isInternalNote: internal }) : onClose())}
    >
      {!t ? (
        <div className={styles.empty}>Loading…</div>
      ) : (
        <>
          <div className={styles.muted}>
            {who(t.requesterId)} ({ROLE_LABELS[t.requesterRole]}) · {t.category} · <span style={{ color: PRIORITY_COLORS[t.priority], fontWeight: 600 }}>{t.priority}</span> · raised {when(t.createdAt)}
          </div>
          <div>
            <Where t={t} />
          </div>
          <div style={{ whiteSpace: "pre-wrap", background: "#f8fafc", borderRadius: 8, padding: 12 }}>{t.description}</div>
          {(t.replies || []).map((r, i) => (
            <div key={i} style={{ borderLeft: `3px solid ${r.isInternalNote ? "#f59e0b" : "#cbd5e1"}`, paddingLeft: 10 }}>
              <div className={styles.muted}>
                {r.authorName}
                {r.authorRole ? ` · ${ROLE_LABELS[r.authorRole] || r.authorRole}` : ""} · {when(r.createdAt)}
                {r.isInternalNote ? " · internal note" : ""}
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{r.message}</div>
            </div>
          ))}
          {isSd && t.priorityChangeRequested?.status && (
            <div className={styles.muted}>
              Priority change to {t.priorityChangeRequested.to}: {t.priorityChangeRequested.status === "pending" ? "waiting for ScratchX" : t.priorityChangeRequested.status}
            </div>
          )}

          {open && (
            <Field label={internal ? "Internal note (only you and ScratchX see it)" : "Reply"} id="t-reply">
              <textarea id="t-reply" className={styles.input} rows={3} maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
          )}
          {open && isSd && (
            <label className={styles.check}>
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
            </label>
          )}

          {/* Actions */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            {open && (isRequester || (isSd && t.level === "network")) && (
              <button type="button" className={styles.linkButton} onClick={() => setPanel(panel === "resolve" ? null : "resolve")}>
                {isRequester ? "Mark resolved" : "Resolve"}
              </button>
            )}
            {open && isSd && t.level === "network" && (
              <button type="button" className={styles.linkButton} style={{ color: "#b91c1c" }} onClick={() => setPanel(panel === "escalate" ? null : "escalate")}>
                Escalate to ScratchX
              </button>
            )}
            {open && isSd && t.priorityChangeRequested?.status !== "pending" && (
              <button type="button" className={styles.linkButton} onClick={() => setPanel(panel === "priority" ? null : "priority")}>
                Ask to change priority
              </button>
            )}
            {!open && (isRequester || isSd) && (
              <button type="button" className={styles.linkButton} onClick={() => act.mutate({ action: "reopen" })}>
                Reopen
              </button>
            )}
          </div>

          {panel === "resolve" && (
            <div className={styles.card} style={{ margin: 0 }}>
              <Field label="How it was fixed (optional, the requester sees it)" id="t-res">
                <textarea id="t-res" className={styles.input} rows={2} value={form.note || ""} onChange={set("note")} />
              </Field>
              <button type="button" className={styles.primaryButton} disabled={act.isPending} onClick={() => act.mutate({ action: "resolve", note: form.note })}>
                Resolve ticket
              </button>
            </div>
          )}
          {panel === "escalate" && (
            <div className={styles.card} style={{ margin: 0 }}>
              <Field label="What kind of issue" id="t-esc-type">
                <select id="t-esc-type" className={styles.select} value={form.escalationType || ""} onChange={set("escalationType")}>
                  <option value="">Choose</option>
                  <option value="retailer">Retailer issue</option>
                  <option value="technical">Technical issue</option>
                  <option value="financial">Financial issue</option>
                </select>
              </Field>
              <Field label="For ScratchX: what has been tried, what is needed" id="t-esc-note">
                <textarea id="t-esc-note" className={styles.input} rows={3} value={form.note || ""} onChange={set("note")} />
              </Field>
              <button
                type="button"
                className={styles.dangerButton}
                disabled={act.isPending || !form.escalationType || !form.note?.trim()}
                onClick={() => act.mutate({ action: "escalate", escalationType: form.escalationType, note: form.note })}
              >
                Escalate
              </button>
            </div>
          )}
          {panel === "priority" && (
            <div className={styles.card} style={{ margin: 0 }}>
              <Field label="New priority" id="t-pri-new">
                <select id="t-pri-new" className={styles.select} value={form.priority || ""} onChange={set("priority")}>
                  <option value="">Choose</option>
                  {PRIORITIES.filter((p) => p !== t.priority).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </Field>
              <Field label="Why" id="t-pri-why">
                <textarea id="t-pri-why" className={styles.input} rows={2} value={form.reason || ""} onChange={set("reason")} />
              </Field>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={act.isPending || !form.priority || !form.reason?.trim()}
                onClick={() => act.mutate({ action: "request_priority", priority: form.priority, reason: form.reason })}
              >
                Send to ScratchX
              </button>
            </div>
          )}
        </>
      )}
    </AdminModal>
  );
}

export default function TicketsPage() {
  return (
    <Suspense>
      <TicketsScreen />
    </Suspense>
  );
}
