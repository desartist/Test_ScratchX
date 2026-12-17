"use client";

// Super_Admin: every Super Distributor, and the form to appoint a new one.
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import AdminModal, { Field, StatusBadge } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import { useAdminSuperDistributorsQuery, useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const BLANK = {
  name: "",
  email: "",
  phone: "",
  password: "",
  companyName: "",
  appointmentStart: "",
  appointmentEnd: "",
  overrideCommissionRate: "",
  canRegisterRetailers: false,
  agreementDocUrl: "",
  reason: "",
};

export default function AdminSuperDistributorsPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const { data, isPending, error } = useAdminSuperDistributorsQuery({ q, status });
  const [creating, setCreating] = useState(false);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Super Distributors</h1>
            <p>Regional partners who supervise a network of distributors</p>
          </div>
          <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
            <Plus size={16} /> Add Super Distributor
          </button>
        </div>

        <div className={styles.card}>
          <div className={styles.toolbar}>
            <div className={styles.search}>
              <div style={{ position: "relative" }}>
                <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "#94a3b8" }} />
                <input
                  id="sd-search"
                  aria-label="Search Super Distributors"
                  className={styles.input}
                  style={{ paddingLeft: 36 }}
                  placeholder="Search name, email or company"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
            <select className={styles.select} style={{ width: 180 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div className={styles.card}>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.length ? (
            <div className={styles.empty}>
              {q || status ? "No Super Distributors match." : "No Super Distributors yet. Add the first one to start building regions."}
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Super Distributor</th>
                    <th>Region</th>
                    <th>Distributors</th>
                    <th>Retailers</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((sd) => (
                    <tr key={sd._id} className={styles.rowLink} onClick={() => router.push(`/admin-super-distributors/${sd._id}`)}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{sd.profile?.companyName || sd.name}</div>
                        <div className={styles.muted}>
                          {sd.name} · {sd.email}
                        </div>
                      </td>
                      <td>{sd.region ? `${sd.region.name} (${sd.region.code})` : <span className={styles.muted}>Not assigned</span>}</td>
                      <td className={styles.num}>{sd.distributorCount}</td>
                      <td className={styles.num}>{sd.retailerCount}</td>
                      <td>
                        <StatusBadge status={sd.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {creating && <CreateSuperDistributorModal onClose={() => setCreating(false)} onCreated={(id) => router.push(`/admin-super-distributors/${id}`)} />}
    </div>
  );
}

function CreateSuperDistributorModal({ onClose, onCreated }) {
  const [form, setForm] = useState(BLANK);
  const mutation = useAdminNetworkMutation();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const ready = form.name.trim() && form.email.trim() && form.password && form.reason.trim();

  return (
    <AdminModal
      title="Add Super Distributor"
      submitLabel="Create"
      onClose={onClose}
      canSubmit={!!ready}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() =>
        mutation.mutate(
          { method: "POST", url: "/api/admin/super-distributors", body: form },
          { onSuccess: (sd) => onCreated(sd._id) }
        )
      }
    >
      <div className={styles.pair}>
        <Field label="Contact name" id="sd-name">
          <input id="sd-name" className={styles.input} value={form.name} onChange={set("name")} autoFocus />
        </Field>
        <Field label="Company" id="sd-company">
          <input id="sd-company" className={styles.input} value={form.companyName} onChange={set("companyName")} />
        </Field>
      </div>
      <div className={styles.pair}>
        <Field label="Email" id="sd-email">
          <input id="sd-email" type="email" className={styles.input} value={form.email} onChange={set("email")} />
        </Field>
        <Field label="Phone" id="sd-phone">
          <input id="sd-phone" className={styles.input} value={form.phone} onChange={set("phone")} />
        </Field>
      </div>
      <Field label="Temporary password" id="sd-password" hint="They can change it after logging in.">
        <input id="sd-password" type="password" autoComplete="new-password" className={styles.input} value={form.password} onChange={set("password")} />
      </Field>
      <div className={styles.pair}>
        <Field label="Appointment starts" id="sd-start">
          <input id="sd-start" type="date" className={styles.input} value={form.appointmentStart} onChange={set("appointmentStart")} />
        </Field>
        <Field label="Appointment ends" id="sd-end">
          <input id="sd-end" type="date" className={styles.input} value={form.appointmentEnd} onChange={set("appointmentEnd")} />
        </Field>
      </div>
      <div className={styles.pair}>
        <Field label="Override commission %" id="sd-rate" hint="Not paid out yet: override commission is switched on in a later release.">
          <input id="sd-rate" type="number" min="0" max="100" step="0.1" className={styles.input} value={form.overrideCommissionRate} onChange={set("overrideCommissionRate")} />
        </Field>
        <Field label="Agreement link" id="sd-agreement">
          <input id="sd-agreement" type="url" className={styles.input} placeholder="https://" value={form.agreementDocUrl} onChange={set("agreementDocUrl")} />
        </Field>
      </div>
      <label className={styles.check}>
        <input type="checkbox" checked={form.canRegisterRetailers} onChange={set("canRegisterRetailers")} />
        <span>Allowed to register retailers directly</span>
      </label>
      <ReasonField id="sd-reason" value={form.reason} onChange={(reason) => setForm((f) => ({ ...f, reason }))} />
    </AdminModal>
  );
}
