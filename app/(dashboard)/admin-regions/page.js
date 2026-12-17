"use client";

// Super_Admin: regions (states/districts given to one Super Distributor each).
// No two active regions may overlap; the server rejects it and names the holder.
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { StatusBadge } from "@/components/network/AdminModal";
import RegionFormModal from "@/components/network/RegionFormModal";
import { useAdminRegionsQuery } from "@/hooks/queries/useAdminNetworkQuery";
import styles from "@/components/network/adminNetwork.module.css";

const label = (a) => a?.profile?.companyName || a?.name || a?.email;

export default function AdminRegionsPage() {
  const router = useRouter();
  const { data, isPending, error } = useAdminRegionsQuery();
  const [creating, setCreating] = useState(false);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Regions</h1>
            <p>States or districts given to a Super Distributor, split into distributor territories</p>
          </div>
          <button type="button" className={styles.primaryButton} onClick={() => setCreating(true)}>
            <Plus size={16} /> Add region
          </button>
        </div>

        <div className={styles.card}>
          {error ? (
            <div className={styles.error}>{error.message}</div>
          ) : isPending ? (
            <div className={styles.empty}>Loading…</div>
          ) : !data.length ? (
            <div className={styles.empty}>No regions yet.</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Region</th>
                    <th>Area</th>
                    <th>Super Distributor</th>
                    <th>Territories</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((r) => (
                    <tr key={r._id} className={styles.rowLink} onClick={() => router.push(`/admin-regions/${r._id}`)}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.name}</div>
                        <div className={styles.muted}>{r.code}</div>
                      </td>
                      <td>
                        <div className={styles.chips}>
                          {r.states.map((s) => (
                            <span key={s} className={styles.chip}>
                              {s}
                            </span>
                          ))}
                          {r.districts.map((d) => (
                            <span key={`${d.state}-${d.name}`} className={styles.chip}>
                              {d.name}, {d.state}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>{r.superDistributor ? label(r.superDistributor) : <span className={styles.muted}>Not assigned</span>}</td>
                      <td className={styles.num}>{r.territoryCount}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {creating && <RegionFormModal onClose={() => setCreating(false)} onSaved={(r) => router.push(`/admin-regions/${r._id}`)} />}
    </div>
  );
}
