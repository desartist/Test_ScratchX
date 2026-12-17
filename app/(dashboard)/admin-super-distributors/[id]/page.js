"use client";

// Super_Admin: one Super Distributor — profile and appointment, their region, and the
// distributors mapped to them. Every change asks for a reason (saved in the audit log).
import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import AdminModal, { Field, StatusBadge } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import SdTargetsCard from "@/components/network/SdTargetsCard";
import {
  useAdminSuperDistributorQuery,
  useAdminRegionsQuery,
  useAdminNetworkMutation,
} from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
const toDateInput = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");
const label = (a) => a?.profile?.companyName || a?.name || a?.email;

export default function AdminSuperDistributorDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const { data, isPending, error } = useAdminSuperDistributorQuery(id);
  const [dialog, setDialog] = useState(null); // { kind, ...data }

  if (error) {
    return (
      <div className={styles.page}>
        <div className={styles.container}>
          <BackButton onClick={() => router.push("/admin-super-distributors")} />
          <div className={styles.error}>{error.message}</div>
        </div>
      </div>
    );
  }
  if (isPending) {
    return (
      <div className={styles.page}>
        <div className={styles.container}>
          <div className={styles.empty}>Loading…</div>
        </div>
      </div>
    );
  }

  const { superDistributor: sd, region, territories, distributors, availableDistributors } = data;
  const close = () => setDialog(null);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <BackButton onClick={() => router.push("/admin-super-distributors")} />

        <div className={styles.header}>
          <div>
            <h1>{label(sd)}</h1>
            <p>
              Super Distributor · <StatusBadge status={sd.status} />
            </p>
          </div>
          <div className={styles.headerActions}>
            <Link href={`/sd-network?superDistributorId=${sd._id}`} className={styles.secondaryButton}>
              View their network
            </Link>
            <button type="button" className={styles.secondaryButton} onClick={() => setDialog({ kind: "edit" })}>
              <Pencil size={15} /> Edit
            </button>
            {sd.status === "active" ? (
              <button type="button" className={styles.dangerButton} onClick={() => setDialog({ kind: "status", status: "suspended" })}>
                Suspend
              </button>
            ) : (
              <button type="button" className={styles.primaryButton} onClick={() => setDialog({ kind: "status", status: "active" })}>
                Activate
              </button>
            )}
          </div>
        </div>

        <div className={styles.grid2}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Profile</h2>
            </div>
            <dl className={styles.facts}>
              <Fact term="Contact" value={sd.name} />
              <Fact term="Email" value={sd.email} />
              <Fact term="Phone" value={sd.phone || "—"} />
              <Fact term="Appointment" value={`${formatDate(sd.profile?.appointmentStart)} – ${formatDate(sd.profile?.appointmentEnd)}`} />
              <Fact term="Override commission" value={sd.profile?.overrideCommissionRate != null ? `${sd.profile.overrideCommissionRate}%` : "Not set"} />
              <Fact term="Registers retailers" value={sd.profile?.canRegisterRetailers ? "Allowed" : "No"} />
              <Fact term="Sees contacts" value={sd.profile?.canViewContacts ? "Authorized" : "Masked"} />
              <Fact term="Sees outstanding payments" value={sd.profile?.canViewOutstandingPayments ? "Authorized" : "No"} />
              <Fact
                term="Agreement"
                value={
                  sd.profile?.agreementDocUrl ? (
                    <a href={sd.profile.agreementDocUrl} target="_blank" rel="noopener noreferrer">
                      Open agreement
                    </a>
                  ) : (
                    "Not uploaded"
                  )
                }
              />
            </dl>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Region</h2>
              {region ? (
                <button type="button" className={styles.dangerButton} onClick={() => setDialog({ kind: "unassignRegion", region })}>
                  Remove region
                </button>
              ) : (
                <button type="button" className={styles.primaryButton} onClick={() => setDialog({ kind: "assignRegion" })}>
                  Assign region
                </button>
              )}
            </div>
            {region ? (
              <>
                <p style={{ margin: "0 0 10px", fontWeight: 600 }}>
                  <Link href={`/admin-regions/${region._id}`}>
                    {region.name} ({region.code})
                  </Link>
                </p>
                <div className={styles.chips}>
                  {region.states.map((s) => (
                    <span key={s} className={styles.chip}>
                      {s}
                    </span>
                  ))}
                  {region.districts.map((d) => (
                    <span key={`${d.state}-${d.name}`} className={styles.chip}>
                      {d.name}, {d.state}
                    </span>
                  ))}
                </div>
                <p className={styles.hint} style={{ marginTop: 10 }}>
                  {territories.filter((t) => t.status === "active").length} active territories
                </p>
              </>
            ) : (
              <p className={styles.muted}>No region yet. A Super Distributor sees no network numbers until they have one.</p>
            )}
          </section>
        </div>

        <SdTargetsCard sdId={sd._id} />

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>Distributors ({distributors.length})</h2>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={!availableDistributors.length || sd.status !== "active"}
              title={!availableDistributors.length ? "Every distributor already has a Super Distributor" : undefined}
              onClick={() => setDialog({ kind: "addDistributors" })}
            >
              <Plus size={16} /> Add distributors
            </button>
          </div>
          {!distributors.length ? (
            <div className={styles.empty}>No distributors mapped yet.</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Distributor</th>
                    <th>Retailers</th>
                    <th>Sales Executives</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {distributors.map((d) => (
                    <tr key={d._id}>
                      <td>
                        <Link href={`/distributors/${d._id}`} style={{ fontWeight: 600 }}>
                          {label(d)}
                        </Link>
                        <div className={styles.muted}>{d.email}</div>
                      </td>
                      <td className={styles.num}>{d.retailerCount}</td>
                      <td className={styles.num}>{d.salesExecutiveCount}</td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button type="button" className={styles.linkButton} onClick={() => setDialog({ kind: "removeDistributor", distributor: d })}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {dialog?.kind === "edit" && <EditDialog sd={sd} onClose={close} />}
      {dialog?.kind === "status" && <StatusDialog sd={sd} status={dialog.status} onClose={close} />}
      {dialog?.kind === "assignRegion" && <AssignRegionDialog sd={sd} onClose={close} />}
      {dialog?.kind === "unassignRegion" && (
        <ReasonDialog
          title={`Remove ${dialog.region.name} from ${label(sd)}?`}
          message="Their network numbers stop until a region is assigned again. The region and its territories stay."
          submitLabel="Remove region"
          danger
          request={(reason) => ({ method: "PATCH", url: `/api/admin/regions/${dialog.region._id}`, body: { superDistributorId: null, reason } })}
          onClose={close}
        />
      )}
      {dialog?.kind === "addDistributors" && <AddDistributorsDialog sd={sd} options={availableDistributors} onClose={close} />}
      {dialog?.kind === "removeDistributor" && (
        <ReasonDialog
          title={`Remove ${label(dialog.distributor)}?`}
          message="The distributor, its retailers and Sales Executives leave this network. Its territories in this region are unassigned."
          submitLabel="Remove"
          danger
          request={(reason) => ({
            method: "DELETE",
            url: `/api/admin/super-distributors/${sd._id}/distributors`,
            body: { distributorId: dialog.distributor._id, reason },
          })}
          onClose={close}
        />
      )}
    </div>
  );
}

function BackButton({ onClick }) {
  return (
    <button type="button" className={styles.back} onClick={onClick}>
      <ArrowLeft size={16} /> Back
    </button>
  );
}

function Fact({ term, value }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** A confirm dialog whose only input is the reason. */
function ReasonDialog({ title, message, submitLabel, danger, request, onClose }) {
  const [reason, setReason] = useState("");
  const mutation = useAdminNetworkMutation();
  return (
    <AdminModal
      title={title}
      submitLabel={submitLabel}
      danger={danger}
      onClose={onClose}
      canSubmit={!!reason.trim()}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() => mutation.mutate(request(reason.trim()), { onSuccess: onClose })}
    >
      {message && <p className={styles.hint}>{message}</p>}
      <ReasonField value={reason} onChange={setReason} autoFocus />
    </AdminModal>
  );
}

function StatusDialog({ sd, status, onClose }) {
  const suspending = status !== "active";
  return (
    <ReasonDialog
      title={suspending ? `Suspend ${label(sd)}?` : `Activate ${label(sd)}?`}
      message={
        suspending
          ? "They are signed out everywhere and can't log in until reactivated. Their distributors keep working."
          : "They can log in again."
      }
      submitLabel={suspending ? "Suspend" : "Activate"}
      danger={suspending}
      request={(reason) => ({ method: "PATCH", url: `/api/admin/super-distributors/${sd._id}`, body: { status, reason } })}
      onClose={onClose}
    />
  );
}

function EditDialog({ sd, onClose }) {
  const [form, setForm] = useState({
    name: sd.name || "",
    phone: sd.phone || "",
    companyName: sd.profile?.companyName || "",
    appointmentStart: toDateInput(sd.profile?.appointmentStart),
    appointmentEnd: toDateInput(sd.profile?.appointmentEnd),
    overrideCommissionRate: sd.profile?.overrideCommissionRate ?? "",
    canRegisterRetailers: !!sd.profile?.canRegisterRetailers,
    canViewContacts: !!sd.profile?.canViewContacts,
    canViewOutstandingPayments: !!sd.profile?.canViewOutstandingPayments,
    agreementDocUrl: sd.profile?.agreementDocUrl || "",
    reason: "",
  });
  const mutation = useAdminNetworkMutation();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  return (
    <AdminModal
      title="Edit Super Distributor"
      submitLabel="Save changes"
      onClose={onClose}
      canSubmit={!!form.reason.trim() && !!form.name.trim()}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() => mutation.mutate({ method: "PATCH", url: `/api/admin/super-distributors/${sd._id}`, body: form }, { onSuccess: onClose })}
    >
      <div className={styles.pair}>
        <Field label="Contact name" id="edit-name">
          <input id="edit-name" className={styles.input} value={form.name} onChange={set("name")} />
        </Field>
        <Field label="Company" id="edit-company">
          <input id="edit-company" className={styles.input} value={form.companyName} onChange={set("companyName")} />
        </Field>
      </div>
      <Field label="Phone" id="edit-phone">
        <input id="edit-phone" className={styles.input} value={form.phone} onChange={set("phone")} />
      </Field>
      <div className={styles.pair}>
        <Field label="Appointment starts" id="edit-start">
          <input id="edit-start" type="date" className={styles.input} value={form.appointmentStart} onChange={set("appointmentStart")} />
        </Field>
        <Field label="Appointment ends" id="edit-end">
          <input id="edit-end" type="date" className={styles.input} value={form.appointmentEnd} onChange={set("appointmentEnd")} />
        </Field>
      </div>
      <div className={styles.pair}>
        <Field label="Override commission %" id="edit-rate">
          <input id="edit-rate" type="number" min="0" max="100" step="0.1" className={styles.input} value={form.overrideCommissionRate} onChange={set("overrideCommissionRate")} />
        </Field>
        <Field label="Agreement link" id="edit-agreement">
          <input id="edit-agreement" type="url" className={styles.input} value={form.agreementDocUrl} onChange={set("agreementDocUrl")} />
        </Field>
      </div>
      <label className={styles.check}>
        <input type="checkbox" checked={form.canRegisterRetailers} onChange={set("canRegisterRetailers")} />
        <span>Allowed to register retailers directly</span>
      </label>
      {/* "Authorized" access (P1 step 14). */}
      <label className={styles.check}>
        <input type="checkbox" checked={form.canViewContacts} onChange={set("canViewContacts")} />
        <span>Authorized: sees retailer and lead contacts unmasked (screens and CSVs)</span>
      </label>
      <label className={styles.check}>
        <input type="checkbox" checked={form.canViewOutstandingPayments} onChange={set("canViewOutstandingPayments")} />
        <span>Authorized: sees outstanding plan payments in their network</span>
      </label>
      <ReasonField id="edit-reason" value={form.reason} onChange={(reason) => setForm((f) => ({ ...f, reason }))} />
    </AdminModal>
  );
}

function AssignRegionDialog({ sd, onClose }) {
  const { data: regions, isPending } = useAdminRegionsQuery();
  const free = (regions || []).filter((r) => r.status === "active" && !r.superDistributorId);
  const [regionId, setRegionId] = useState("");
  const [reason, setReason] = useState("");
  const mutation = useAdminNetworkMutation();

  return (
    <AdminModal
      title={`Assign a region to ${label(sd)}`}
      submitLabel="Assign"
      onClose={onClose}
      canSubmit={!!regionId && !!reason.trim()}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() =>
        mutation.mutate(
          { method: "PATCH", url: `/api/admin/regions/${regionId}`, body: { superDistributorId: sd._id, reason: reason.trim() } },
          { onSuccess: onClose }
        )
      }
    >
      <Field label="Region" id="assign-region" hint={!isPending && !free.length ? "No free regions. Create one under Regions first." : undefined}>
        <select id="assign-region" className={styles.select} value={regionId} onChange={(e) => setRegionId(e.target.value)} disabled={isPending}>
          <option value="">{isPending ? "Loading…" : "Choose a region"}</option>
          {free.map((r) => (
            <option key={r._id} value={r._id}>
              {r.name} ({r.code}) — {[...r.states, ...r.districts.map((d) => d.name)].join(", ")}
            </option>
          ))}
        </select>
      </Field>
      <ReasonField value={reason} onChange={setReason} />
    </AdminModal>
  );
}

function AddDistributorsDialog({ sd, options, onClose }) {
  const [picked, setPicked] = useState([]);
  const [reason, setReason] = useState("");
  const mutation = useAdminNetworkMutation();
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <AdminModal
      title={`Add distributors to ${label(sd)}`}
      submitLabel={picked.length ? `Add ${picked.length}` : "Add"}
      onClose={onClose}
      canSubmit={!!picked.length && !!reason.trim()}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() =>
        mutation.mutate(
          { method: "POST", url: `/api/admin/super-distributors/${sd._id}/distributors`, body: { distributorIds: picked, reason: reason.trim() } },
          { onSuccess: onClose }
        )
      }
    >
      <p className={styles.hint}>Only distributors without a Super Distributor are listed. Their retailers and Sales Executives move with them.</p>
      <div className={styles.checkGrid} role="group" aria-label="Distributors">
        {options.map((d) => (
          <label key={d._id} className={styles.check}>
            <input type="checkbox" checked={picked.includes(d._id)} onChange={() => toggle(d._id)} />
            <span>
              {label(d)}
              {d.status !== "active" && <span className={styles.muted}> ({d.status})</span>}
            </span>
          </label>
        ))}
      </div>
      <ReasonField value={reason} onChange={setReason} />
    </AdminModal>
  );
}
