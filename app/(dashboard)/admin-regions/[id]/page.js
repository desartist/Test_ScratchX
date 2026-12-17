"use client";

// Super_Admin: one region — its area, its Super Distributor, and its territories
// (cities/pincodes given to one Distributor each). No two active territories may share
// a city or pincode; the server rejects it and names the holder.
import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import AdminModal, { Field, StatusBadge } from "@/components/network/AdminModal";
import ReasonField from "@/components/network/ReasonField";
import PlacesEditor from "@/components/network/PlacesEditor";
import RegionFormModal from "@/components/network/RegionFormModal";
import {
  useAdminRegionQuery,
  useAdminSuperDistributorsQuery,
  useAdminNetworkMutation,
} from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const label = (a) => a?.profile?.companyName || a?.name || a?.email;

export default function AdminRegionDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const { data, isPending, error } = useAdminRegionQuery(id);
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);

  const back = (
    <button type="button" className={styles.back} onClick={() => router.push("/admin-regions")}>
      <ArrowLeft size={16} /> Back
    </button>
  );

  if (error || isPending) {
    return (
      <div className={styles.page}>
        <div className={styles.container}>
          {back}
          {error ? <div className={styles.error}>{error.message}</div> : <div className={styles.empty}>Loading…</div>}
        </div>
      </div>
    );
  }

  const { region, superDistributor, territories, distributorOptions } = data;
  const active = region.status === "active";

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        {back}
        <div className={styles.header}>
          <div>
            <h1>
              {region.name} <span className={styles.muted}>({region.code})</span>
            </h1>
            <p>
              Region · <StatusBadge status={region.status} />
            </p>
          </div>
          <div className={styles.headerActions}>
            {active && (
              <button type="button" className={styles.secondaryButton} onClick={() => setDialog({ kind: "edit" })}>
                <Pencil size={15} /> Edit area
              </button>
            )}
            <button
              type="button"
              className={active ? styles.dangerButton : styles.primaryButton}
              onClick={() => setDialog({ kind: "status", status: active ? "inactive" : "active" })}
            >
              {active ? "Deactivate" : "Reactivate"}
            </button>
          </div>
        </div>

        <div className={styles.grid2}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Area</h2>
            </div>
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
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Super Distributor</h2>
              {active &&
                (superDistributor ? (
                  <button type="button" className={styles.dangerButton} onClick={() => setDialog({ kind: "unassign" })}>
                    Remove
                  </button>
                ) : (
                  <button type="button" className={styles.primaryButton} onClick={() => setDialog({ kind: "assign" })}>
                    Assign
                  </button>
                ))}
            </div>
            {superDistributor ? (
              <Link href={`/admin-super-distributors/${superDistributor._id}`} style={{ fontWeight: 600 }}>
                {label(superDistributor)}
              </Link>
            ) : (
              <p className={styles.muted}>{active ? "Not assigned yet." : "Reactivate the region to assign one."}</p>
            )}
          </section>
        </div>

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>Territories ({territories.filter((t) => t.status === "active").length} active)</h2>
            {active && (
              <button type="button" className={styles.primaryButton} onClick={() => setDialog({ kind: "territory" })}>
                <Plus size={16} /> Add territory
              </button>
            )}
          </div>
          {!territories.length ? (
            <div className={styles.empty}>No territories yet.</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Territory</th>
                    <th>Cities</th>
                    <th>Pincodes</th>
                    <th>Distributor</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {territories.map((t) => (
                    <tr key={t._id}>
                      <td style={{ fontWeight: 600 }}>{t.name}</td>
                      <td>{t.cities.map((c) => c.name).join(", ") || <span className={styles.muted}>—</span>}</td>
                      <td className={styles.num}>
                        {t.pincodes.length > 4 ? `${t.pincodes.slice(0, 4).join(", ")} +${t.pincodes.length - 4}` : t.pincodes.join(", ") || "—"}
                      </td>
                      <td>{t.distributor ? label(t.distributor) : <span className={styles.muted}>Unassigned</span>}</td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {t.status === "active" && (
                          <button type="button" className={styles.linkButton} style={{ color: "#4338ca" }} onClick={() => setDialog({ kind: "territory", territory: t })}>
                            Edit
                          </button>
                        )}
                        {active && (
                          <button
                            type="button"
                            className={styles.linkButton}
                            onClick={() => setDialog({ kind: "territoryStatus", territory: t })}
                          >
                            {t.status === "active" ? "Deactivate" : "Reactivate"}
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
      </div>

      {dialog?.kind === "edit" && <RegionFormModal region={region} onClose={close} />}
      {dialog?.kind === "status" && (
        <ReasonDialog
          title={dialog.status === "inactive" ? `Deactivate ${region.name}?` : `Reactivate ${region.name}?`}
          message={
            dialog.status === "inactive"
              ? "Its territories are deactivated, its area is freed for other regions, and its Super Distributor is removed."
              : "It takes its states and districts back. This fails if another region now holds any of them."
          }
          submitLabel={dialog.status === "inactive" ? "Deactivate" : "Reactivate"}
          danger={dialog.status === "inactive"}
          request={(reason) => ({ method: "PATCH", url: `/api/admin/regions/${region._id}`, body: { status: dialog.status, reason } })}
          onClose={close}
        />
      )}
      {dialog?.kind === "assign" && <AssignSuperDistributorDialog region={region} onClose={close} />}
      {dialog?.kind === "unassign" && (
        <ReasonDialog
          title={`Remove ${label(superDistributor)} from ${region.name}?`}
          message="The region and its territories stay. The Super Distributor sees no network numbers until they get a region again."
          submitLabel="Remove"
          danger
          request={(reason) => ({ method: "PATCH", url: `/api/admin/regions/${region._id}`, body: { superDistributorId: null, reason } })}
          onClose={close}
        />
      )}
      {dialog?.kind === "territory" && (
        <TerritoryDialog region={region} territory={dialog.territory} distributorOptions={distributorOptions} onClose={close} />
      )}
      {dialog?.kind === "territoryStatus" && (
        <ReasonDialog
          title={`${dialog.territory.status === "active" ? "Deactivate" : "Reactivate"} ${dialog.territory.name}?`}
          message={
            dialog.territory.status === "active"
              ? "Its cities and pincodes are freed for other territories."
              : "It takes its cities and pincodes back. This fails if another territory now holds any of them."
          }
          submitLabel={dialog.territory.status === "active" ? "Deactivate" : "Reactivate"}
          danger={dialog.territory.status === "active"}
          request={(reason) => ({
            method: "PATCH",
            url: `/api/admin/territories/${dialog.territory._id}`,
            body: { status: dialog.territory.status === "active" ? "inactive" : "active", reason },
          })}
          onClose={close}
        />
      )}
    </div>
  );
}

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

function AssignSuperDistributorDialog({ region, onClose }) {
  const { data, isPending } = useAdminSuperDistributorsQuery({ status: "active" });
  const free = (data || []).filter((sd) => !sd.region);
  const [sdId, setSdId] = useState("");
  const [reason, setReason] = useState("");
  const mutation = useAdminNetworkMutation();
  return (
    <AdminModal
      title={`Assign ${region.name}`}
      submitLabel="Assign"
      onClose={onClose}
      canSubmit={!!sdId && !!reason.trim()}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() =>
        mutation.mutate(
          { method: "PATCH", url: `/api/admin/regions/${region._id}`, body: { superDistributorId: sdId, reason: reason.trim() } },
          { onSuccess: onClose }
        )
      }
    >
      <Field label="Super Distributor" id="assign-sd" hint={!isPending && !free.length ? "Every active Super Distributor already has a region." : undefined}>
        <select id="assign-sd" className={styles.select} value={sdId} onChange={(e) => setSdId(e.target.value)} disabled={isPending}>
          <option value="">{isPending ? "Loading…" : "Choose a Super Distributor"}</option>
          {free.map((sd) => (
            <option key={sd._id} value={sd._id}>
              {label(sd)} — {sd.email}
            </option>
          ))}
        </select>
      </Field>
      <ReasonField value={reason} onChange={setReason} />
    </AdminModal>
  );
}

function TerritoryDialog({ region, territory, distributorOptions, onClose }) {
  const regionStates = [...new Set([...region.states, ...region.districts.map((d) => d.state)])];
  const [form, setForm] = useState({
    name: territory?.name || "",
    cities: territory?.cities?.map((c) => ({ state: c.state, name: c.name })) || [],
    pincodes: territory?.pincodes?.join(", ") || "",
    distributorId: territory?.distributorId ? String(territory.distributorId) : "",
    reason: "",
  });
  const mutation = useAdminNetworkMutation();
  const cities = form.cities.filter((c) => c.state && c.name.trim());
  const pincodes = form.pincodes.split(/[\s,]+/).filter(Boolean);
  const ready = form.name.trim() && (cities.length || pincodes.length) && form.reason.trim();

  return (
    <AdminModal
      title={territory ? `Edit ${territory.name}` : `Add a territory to ${region.name}`}
      submitLabel={territory ? "Save changes" : "Create territory"}
      onClose={onClose}
      canSubmit={!!ready}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() => {
        const body = { name: form.name, cities, pincodes, distributorId: form.distributorId || null, reason: form.reason.trim() };
        mutation.mutate(
          territory
            ? { method: "PATCH", url: `/api/admin/territories/${territory._id}`, body }
            : { method: "POST", url: "/api/admin/territories", body: { ...body, regionId: region._id } },
          { onSuccess: onClose }
        );
      }}
    >
      <Field label="Territory name" id="territory-name">
        <input id="territory-name" className={styles.input} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} autoFocus />
      </Field>
      <PlacesEditor
        label="Cities"
        noun="city"
        states={regionStates}
        places={form.cities}
        onChange={(next) => setForm((f) => ({ ...f, cities: next }))}
      />
      <Field label="Pincodes" id="territory-pincodes" hint="6-digit pincodes, separated by commas or spaces.">
        <textarea
          id="territory-pincodes"
          className={styles.input}
          rows={2}
          value={form.pincodes}
          onChange={(e) => setForm((f) => ({ ...f, pincodes: e.target.value }))}
        />
      </Field>
      <Field
        label="Distributor"
        id="territory-distributor"
        hint={
          region.superDistributorId
            ? "Only distributors under this region's Super Distributor can hold it."
            : "This region has no Super Distributor, so only distributors without one are listed."
        }
      >
        <select
          id="territory-distributor"
          className={styles.select}
          value={form.distributorId}
          onChange={(e) => setForm((f) => ({ ...f, distributorId: e.target.value }))}
        >
          <option value="">Unassigned</option>
          {distributorOptions.map((d) => (
            <option key={d._id} value={d._id}>
              {label(d)}
            </option>
          ))}
        </select>
      </Field>
      <ReasonField value={form.reason} onChange={(reason) => setForm((f) => ({ ...f, reason }))} />
    </AdminModal>
  );
}
