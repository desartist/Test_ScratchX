"use client";

// Tasks and follow-ups for Distributors, Sales Executives and Super Distributors
// (docs/super-distributor.md, P1 step 3).
//  - Mine: what I have to do. Lead follow-ups appear here on their own and close when I log
//    activity on the lead (a stage change, a note, converting it).
//  - Team (a Distributor): mine and my Sales Executives'.
//  - Network (a Super Distributor): every task in my network.
import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import AdminModal, { Field } from "@/components/network/AdminModal";
import { Tabs, formatNumber } from "@/components/network/SdShared";
import styles from "@/components/network/adminNetwork.module.css";

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api/tasks${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Something went wrong");
  return json.data;
}

const TYPE_LABELS = { follow_up: "Follow-up", activity: "Task", renewal: "Renewal", check_in: "Check-in" };
const ROLE_LABELS = { Distributor: "Distributor", Sales_Executive: "Sales Executive", Super_Distributor: "Super Distributor" };
// Where a task's lead or retailer lives for this role.
function relatedHref(t, role) {
  if (t.relatedType === "Lead") return role === "Sales_Executive" ? "/my-leads" : role === "Super_Distributor" ? "/sd-leads" : "/leads";
  if (t.relatedType === "ImprovementPlan" && t.distributorId) return role === "Super_Distributor" ? `/sd-network/distributors/${t.distributorId}` : "/performance";
  if (t.relatedType === "Account") return role === "Sales_Executive" ? "/my-retailers" : role === "Super_Distributor" ? "/sd-retailers" : `/retailers/${t.relatedId}`;
  return null;
}
const who = (a) => a?.profile?.companyName || a?.name || a?.email || "—";
const dueText = (d) =>
  new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function TasksScreen() {
  const { account } = useAuthContext();
  const role = account?.role;
  const search = useSearchParams();
  const views = [
    { id: "mine", label: "Mine" },
    ...(role === "Distributor" ? [{ id: "team", label: "My team" }] : []),
    ...(role === "Super_Distributor" ? [{ id: "network", label: "Network" }] : []),
  ];
  const initialView = views.some((v) => v.id === search.get("view")) ? search.get("view") : "mine";
  const [view, setView] = useState(initialView);
  const [bucket, setBucket] = useState(search.get("bucket") || "overdue");
  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState(null);
  const [delegating, setDelegating] = useState(null);

  const params = new URLSearchParams({ view, bucket, limit: "100" });
  const { data, error, isPending } = useQuery({
    queryKey: ["tasks", view, bucket],
    queryFn: () => api(`?${params}`),
    placeholderData: keepPreviousData,
    enabled: !!role,
  });
  const assignees = useQuery({ queryKey: ["task-assignees"], queryFn: () => api("/assignees"), enabled: !!role });

  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["tasks"] });
  const act = useMutation({ mutationFn: ({ id, body }) => api(`/${id}`, { method: "PATCH", body }), onSuccess: refresh });
  const create = useMutation({ mutationFn: (body) => api("", { method: "POST", body }), onSuccess: refresh });

  const counts = data?.counts || {};
  const showAssignee = view !== "mine";
  const executives = (assignees.data?.assignees || []).filter((a) => a.role === "Sales_Executive");
  const mine = (t) => String(t.assignedTo?._id || t.assignedTo) === String(account?._id);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Tasks</h1>
            <p>Follow-ups from your leads, and tasks assigned to you{role === "Super_Distributor" ? " or your network" : ""}</p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
              <Plus size={16} /> {role === "Super_Distributor" ? "Assign a task" : "New task"}
            </button>
          </div>
        </div>

        {views.length > 1 && <Tabs label="Whose tasks" active={view} onChange={setView} tabs={views} />}
        <Tabs
          label="When"
          active={bucket}
          onChange={setBucket}
          tabs={[
            { id: "overdue", label: "Overdue", count: counts.overdue },
            { id: "today", label: "Due today", count: counts.today },
            { id: "upcoming", label: "Upcoming", count: counts.upcoming },
            { id: "done", label: "Done", count: counts.done },
          ]}
        />

        <section className={styles.card}>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.tasks.length ? (
            <div className={styles.empty}>
              {bucket === "overdue" ? "Nothing overdue." : bucket === "today" ? "Nothing else due today." : bucket === "upcoming" ? "Nothing coming up." : "Nothing closed yet."}
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table} style={{ minWidth: showAssignee ? 720 : 600 }}>
                <thead>
                  <tr>
                    <th>Task</th>
                    {showAssignee && <th>Assigned to</th>}
                    <th>From</th>
                    <th>{bucket === "done" ? "Closed" : "Due"}</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {data.tasks.map((t) => (
                    <tr key={t._id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {relatedHref(t, role) ? <Link href={relatedHref(t, role)}>{t.title}</Link> : t.title}
                        </div>
                        <div className={styles.muted}>
                          {TYPE_LABELS[t.type]}
                          {t.notes ? ` · ${t.notes}` : ""}
                          {t.outcome ? ` · ${t.outcome}` : ""}
                        </div>
                      </td>
                      {showAssignee && (
                        <td>
                          <div>{who(t.assignedTo)}</div>
                          <div className={styles.muted}>{ROLE_LABELS[t.assignedTo?.role] || ""}</div>
                        </td>
                      )}
                      <td>{t.assignedBy ? who(t.assignedBy) : <span className={styles.muted}>Lead follow-up date</span>}</td>
                      <td style={bucket === "overdue" ? { color: "#b91c1c", fontWeight: 600 } : undefined}>
                        {bucket === "done" ? (
                          <>
                            {t.status === "done" ? (t.onTime ? "On time" : "Late") : "Cancelled"}
                            <div className={styles.muted}>{dueText(t.completedAt || t.updatedAt)}</div>
                          </>
                        ) : (
                          dueText(t.dueAt)
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                        {t.status === "open" && mine(t) && t.type !== "follow_up" && (
                          <button type="button" className={styles.linkButton} onClick={() => setCompleting(t)}>
                            Mark done
                          </button>
                        )}
                        {t.status === "open" && mine(t) && t.type === "follow_up" && <span className={styles.muted}>Log activity on the lead</span>}
                        {t.status === "open" && mine(t) && t.type !== "follow_up" && role === "Distributor" && executives.length > 0 && (
                          <button type="button" className={styles.linkButton} style={{ marginLeft: 12 }} onClick={() => setDelegating(t)}>
                            Hand on
                          </button>
                        )}
                        {t.status === "open" && t.type !== "follow_up" && String(t.assignedBy?._id) === String(account?._id) && !mine(t) && (
                          <button
                            type="button"
                            className={styles.linkButton}
                            style={{ marginLeft: 12 }}
                            onClick={() => window.confirm(`Cancel "${t.title}"?`) && act.mutate({ id: t._id, body: { action: "cancel" } })}
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.total > data.tasks.length && <p className={styles.muted}>Showing {formatNumber(data.tasks.length)} of {formatNumber(data.total)}.</p>}
            </div>
          )}
          {act.error && <div className={styles.error}>{act.error.message}</div>}
        </section>
      </div>

      {creating && (
        <NewTaskModal
          role={role}
          assignees={assignees.data?.assignees || []}
          onClose={() => {
            setCreating(false);
            create.reset();
          }}
          submitting={create.isPending}
          error={create.error?.message}
          onSubmit={(body) => create.mutate(body, { onSuccess: () => setCreating(false) })}
        />
      )}
      {completing && (
        <CompleteModal
          task={completing}
          submitting={act.isPending}
          error={act.error?.message}
          onClose={() => {
            setCompleting(null);
            act.reset();
          }}
          onSubmit={(outcome) => act.mutate({ id: completing._id, body: { action: "complete", outcome } }, { onSuccess: () => setCompleting(null) })}
        />
      )}
      {delegating && (
        <DelegateModal
          task={delegating}
          executives={executives}
          submitting={act.isPending}
          error={act.error?.message}
          onClose={() => {
            setDelegating(null);
            act.reset();
          }}
          onSubmit={(salesExecutiveId) => act.mutate({ id: delegating._id, body: { action: "delegate", salesExecutiveId } }, { onSuccess: () => setDelegating(null) })}
        />
      )}
    </div>
  );
}

function defaultDue() {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  d.setHours(11, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function NewTaskModal({ role, assignees, onClose, onSubmit, submitting, error }) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [dueAt, setDueAt] = useState(defaultDue);
  const [assignedTo, setAssignedTo] = useState("");
  const needsAssignee = role === "Super_Distributor";
  return (
    <AdminModal
      title={needsAssignee ? "Assign a task to a distributor" : "New task"}
      onClose={onClose}
      submitLabel={needsAssignee ? "Assign" : "Add task"}
      submitting={submitting}
      canSubmit={!!title.trim() && !!dueAt && (!needsAssignee || !!assignedTo)}
      error={error}
      onSubmit={() => onSubmit({ title, notes, dueAt: new Date(dueAt).toISOString(), assignedTo: assignedTo || undefined })}
    >
      <Field label="What needs doing" id="task-title">
        <input id="task-title" className={styles.input} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Visit the three new shops in Kochi" />
      </Field>
      <Field label="Notes (optional)" id="task-notes">
        <textarea id="task-notes" className={styles.input} rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <Field label="Due" id="task-due">
        <input id="task-due" type="datetime-local" className={styles.input} value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
      </Field>
      {assignees.length > 1 || needsAssignee ? (
        <Field
          label="For"
          id="task-for"
          hint={needsAssignee ? "Tasks go through the distributor; they can hand it to one of their Sales Executives." : undefined}
        >
          <select id="task-for" className={styles.select} value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            {needsAssignee ? <option value="">Choose a distributor</option> : null}
            {assignees.map((a) => (
              <option key={a._id} value={a.name === "Me" ? "" : a._id}>
                {a.name}
                {a.role === "Sales_Executive" ? " (Sales Executive)" : ""}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </AdminModal>
  );
}

function CompleteModal({ task, onClose, onSubmit, submitting, error }) {
  const [outcome, setOutcome] = useState("");
  return (
    <AdminModal title={`Done: ${task.title}`} onClose={onClose} submitLabel="Mark done" submitting={submitting} error={error} onSubmit={() => onSubmit(outcome)}>
      <Field label="What happened (optional)" id="task-outcome">
        <textarea id="task-outcome" className={styles.input} rows={3} maxLength={2000} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      </Field>
    </AdminModal>
  );
}

function DelegateModal({ task, executives, onClose, onSubmit, submitting, error }) {
  const [to, setTo] = useState("");
  return (
    <AdminModal title={`Hand on: ${task.title}`} onClose={onClose} submitLabel="Hand on" submitting={submitting} canSubmit={!!to} error={error} onSubmit={() => onSubmit(to)}>
      <Field label="Sales Executive" id="task-delegate">
        <select id="task-delegate" className={styles.select} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose</option>
          {executives.map((e) => (
            <option key={e._id} value={e._id}>
              {e.name}
            </option>
          ))}
        </select>
      </Field>
    </AdminModal>
  );
}

export default function TasksPage() {
  return (
    <Suspense>
      <TasksScreen />
    </Suspense>
  );
}
