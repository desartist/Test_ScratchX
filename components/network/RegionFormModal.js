"use client";

import React, { useState } from "react";
import AdminModal, { Field } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import PlacesEditor from "@/components/network/PlacesEditor";
import { INDIAN_STATES } from "@/lib/network/indianStates";
import { useAdminNetworkMutation } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

/** Create (no `region`) or edit a region's name, code, states and districts. */
export default function RegionFormModal({ region, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: region?.name || "",
    code: region?.code || "",
    states: region?.states || [],
    districts: region?.districts?.map((d) => ({ state: d.state, name: d.name })) || [],
    reason: "",
  });
  const mutation = useAdminNetworkMutation();
  const toggleState = (s) =>
    setForm((f) => ({ ...f, states: f.states.includes(s) ? f.states.filter((x) => x !== s) : [...f.states, s] }));
  const districts = form.districts.filter((d) => d.state && d.name.trim());
  const ready = form.name.trim() && (region || form.code.trim()) && (form.states.length || districts.length) && form.reason.trim();

  return (
    <AdminModal
      title={region ? `Edit ${region.name}` : "Add region"}
      submitLabel={region ? "Save changes" : "Create region"}
      onClose={onClose}
      canSubmit={!!ready}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() => {
        const body = { name: form.name, states: form.states, districts, reason: form.reason.trim() };
        mutation.mutate(
          region
            ? { method: "PATCH", url: `/api/admin/regions/${region._id}`, body }
            : { method: "POST", url: "/api/admin/regions", body: { ...body, code: form.code } },
          { onSuccess: (saved) => (onSaved ? onSaved(saved) : onClose()) }
        );
      }}
    >
      <div className={styles.pair}>
        <Field label="Region name" id="region-name">
          <input id="region-name" className={styles.input} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} autoFocus />
        </Field>
        <Field label="Code" id="region-code" hint={region ? "The code can't change." : "Short and unique, like SOUTH-1."}>
          <input
            id="region-code"
            className={styles.input}
            value={form.code}
            disabled={!!region}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          />
        </Field>
      </div>
      <div className={styles.field}>
        <span className={styles.label}>Whole states</span>
        <div className={styles.checkGrid} role="group" aria-label="States">
          {INDIAN_STATES.map((s) => (
            <label key={s} className={styles.check}>
              <input type="checkbox" checked={form.states.includes(s)} onChange={() => toggleState(s)} />
              <span>{s}</span>
            </label>
          ))}
        </div>
      </div>
      <PlacesEditor
        label="Districts (optional)"
        hint="For a region smaller than a state. A district can't sit in a state another region holds."
        noun="district"
        places={form.districts}
        onChange={(districts) => setForm((f) => ({ ...f, districts }))}
      />
      <ReasonField value={form.reason} onChange={(reason) => setForm((f) => ({ ...f, reason }))} />
    </AdminModal>
  );
}
