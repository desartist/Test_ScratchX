"use client";

import React, { useEffect, useState } from "react";
import { X, AlertCircle } from "lucide-react";
import {
  useLeadDetailQuery,
  useUpdateLeadMutation,
  useAddLeadNoteMutation,
  useConvertLeadMutation,
} from "@/hooks/queries/useLeadsQuery";
import { useSalesExecutivesQuery } from "@/hooks/queries/useSalesExecutivesQuery";
import { useAuthContext } from "@/components/auth/AuthContext";
import AddBusinessModal from "@/components/distributor/AddBusinessModal";
import { MANUAL_LEAD_STATUSES, WON_LEAD_STATUSES, LEAD_INTEREST_LEVELS, STATUS_COLORS } from "@/lib/leadDisplay";
// Base drawer chrome reused verbatim from the Customer detail drawer so this
// feels like the same application, not a bolted-on CRM screen.
import drawerStyles from "@/components/customers/CustomerDetailDrawer.module.css";
import styles from "./LeadDetailDrawer.module.css";
import { SALES_EXECUTIVE_ENABLED } from "@/lib/featureFlags";

function toDateInputValue(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

export default function LeadDetailDrawer({ isOpen, onClose, leadId }) {
  const { account } = useAuthContext();
  const isDistributorOrAdmin = ["Distributor", "Super_Admin"].includes(account?.role);

  const { data: lead, isPending: loading } = useLeadDetailQuery(leadId);
  // Only a Distributor (or Super_Admin) reassigns; the list would 403 for a Sales Executive.
  const { data: execData } = useSalesExecutivesQuery({ enabled: isDistributorOrAdmin });
  const executives = execData?.executives || [];

  const updateMutation = useUpdateLeadMutation();
  const addNoteMutation = useAddLeadNoteMutation();
  const convertMutation = useConvertLeadMutation();

  const [noteText, setNoteText] = useState("");
  const [error, setError] = useState(null);
  // A pincode in another distributor's territory is saved, with this notice (P1 step 10).
  const [territoryNotice, setTerritoryNotice] = useState(null);
  const [showConvertModal, setShowConvertModal] = useState(false);
  // Choosing "Lost" asks for a reason before it is saved.
  const [lostReasonDraft, setLostReasonDraft] = useState(null);
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    // Same open/close-reset-on-open pattern as CustomerDetailDrawer.js —
    // deliberate, precedented elsewhere in this codebase.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    // Deferred to next frame so the drawer mounts at its closed transform
    // first, then transitions in — a synchronous setState here would skip
    // straight to the open state with no animation.
    const raf = requestAnimationFrame(() => setIsAnimating(true));
    return () => cancelAnimationFrame(raf);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFieldUpdate = async (updates) => {
    setError(null);
    try {
      const saved = await updateMutation.mutateAsync({ leadId, ...updates });
      if (updates.pincode !== undefined) setTerritoryNotice(saved?.territoryWarning?.message || null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAddNote = async () => {
    if (!noteText.trim()) return;
    setError(null);
    try {
      await addNoteMutation.mutateAsync({ leadId, message: noteText.trim() });
      setNoteText("");
    } catch (err) {
      setError(err.message);
    }
  };

  const handleConverted = async (merchant) => {
    if (!merchant?._id) return;
    setError(null);
    try {
      await convertMutation.mutateAsync({ leadId, retailerId: merchant._id });
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <div className={`${drawerStyles.overlay} ${isAnimating ? drawerStyles.visible : ""}`} onClick={onClose} />
      <div className={`${drawerStyles.drawer} ${isAnimating ? drawerStyles.visible : ""}`}>
        <div className={drawerStyles.header}>
          <h2 className={drawerStyles.title}>Lead Details</h2>
          <button className={drawerStyles.closeBtn} onClick={onClose} aria-label="Close">
            <X size={24} />
          </button>
        </div>

        <div className={drawerStyles.content}>
          {loading || !lead ? (
            <p className={styles.emptyText}>Loading...</p>
          ) : (
            <>
              {territoryNotice && (
                <div className={styles.errorBanner} style={{ background: "#fef9c3", color: "#854d0e", borderColor: "#fde68a" }} role="status">
                  {territoryNotice}
                </div>
              )}
              {error && (
                <div className={styles.errorBanner}>
                  <AlertCircle size={16} style={{ marginRight: 6, verticalAlign: "text-bottom" }} />
                  {error}
                </div>
              )}

              <section className={drawerStyles.section}>
                <h3 className={drawerStyles.sectionTitle}>Business Information</h3>
                <div className={drawerStyles.infoGrid}>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Business Name</span>
                    <span className={drawerStyles.value}>{lead.businessName}</span>
                  </div>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Owner / Contact</span>
                    <span className={drawerStyles.value}>{lead.ownerName}</span>
                  </div>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Phone</span>
                    <span className={drawerStyles.value}>{lead.phone}</span>
                  </div>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Email</span>
                    <span className={drawerStyles.value}>{lead.email || "Not provided"}</span>
                  </div>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Location</span>
                    <span className={drawerStyles.value}>
                      {[lead.city, lead.state].filter(Boolean).join(", ") || "—"}
                    </span>
                  </div>
                  <div className={drawerStyles.infoItem}>
                    <span className={drawerStyles.label}>Category</span>
                    <span className={drawerStyles.value}>{lead.businessCategory || "—"}</span>
                  </div>
                </div>
              </section>

              <section className={drawerStyles.section}>
                <h3 className={drawerStyles.sectionTitle}>Pipeline</h3>
                <div className={styles.actionsRow}>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Status</label>
                    <select
                      className={styles.fieldSelect}
                      value={lostReasonDraft !== null ? "Lost" : lead.status}
                      // Converted and Activated aren't picked by hand (convert / first live campaign).
                      disabled={WON_LEAD_STATUSES.includes(lead.status)}
                      onChange={(e) => {
                        if (e.target.value === "Lost") setLostReasonDraft(lead.lostReason || "");
                        else {
                          setLostReasonDraft(null);
                          handleFieldUpdate({ status: e.target.value });
                        }
                      }}
                    >
                      {(WON_LEAD_STATUSES.includes(lead.status) ? [lead.status] : MANUAL_LEAD_STATUSES).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Interest Level</label>
                    <select
                      className={styles.fieldSelect}
                      value={lead.interestLevel || ""}
                      onChange={(e) => handleFieldUpdate({ interestLevel: e.target.value || null })}
                    >
                      <option value="">Not set</option>
                      {LEAD_INTEREST_LEVELS.map((l) => (
                        <option key={l} value={l}>{l}</option>
                      ))}
                    </select>
                  </div>

                  {SALES_EXECUTIVE_ENABLED && isDistributorOrAdmin && (
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Assigned To</label>
                      <select
                        className={styles.fieldSelect}
                        value={lead.assignedTo?._id || ""}
                        onChange={(e) => handleFieldUpdate({ assignedTo: e.target.value || null })}
                      >
                        <option value="">Unassigned</option>
                        {executives.map((ex) => (
                          <option key={ex._id} value={ex._id}>{ex.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Demo Date</label>
                    <input
                      type="datetime-local"
                      className={styles.fieldInput}
                      value={toDateInputValue(lead.demoDate)}
                      onChange={(e) => handleFieldUpdate({ demoDate: e.target.value || null })}
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Next Follow-up</label>
                    <input
                      type="datetime-local"
                      className={styles.fieldInput}
                      value={toDateInputValue(lead.nextFollowUpDate)}
                      onChange={(e) => handleFieldUpdate({ nextFollowUpDate: e.target.value || null })}
                    />
                  </div>
                </div>

                {lostReasonDraft !== null && (
                  <div className={styles.fieldGroup} style={{ marginTop: 12 }}>
                    <label className={styles.fieldLabel} htmlFor="lead-lost-reason">Why was it lost?</label>
                    <input
                      id="lead-lost-reason"
                      className={styles.fieldInput}
                      value={lostReasonDraft}
                      placeholder="e.g. Not interested, chose a competitor, closed down"
                      autoFocus
                      onChange={(e) => setLostReasonDraft(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                      <button
                        type="button"
                        className={styles.convertBtn}
                        disabled={!lostReasonDraft.trim()}
                        onClick={async () => {
                          await handleFieldUpdate({ status: "Lost", lostReason: lostReasonDraft.trim() });
                          setLostReasonDraft(null);
                        }}
                      >
                        Mark lost
                      </button>
                      <button type="button" className={styles.fieldSelect} style={{ width: "auto" }} onClick={() => setLostReasonDraft(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className={styles.actionsRow} style={{ marginTop: 12 }}>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel} htmlFor="lead-pincode">Pincode</label>
                    <input
                      key={`${lead._id}-pincode`}
                      id="lead-pincode"
                      className={styles.fieldInput}
                      inputMode="numeric"
                      maxLength={6}
                      defaultValue={lead.pincode || ""}
                      onBlur={(e) => e.target.value !== (lead.pincode || "") && handleFieldUpdate({ pincode: e.target.value.trim() || null })}
                    />
                  </div>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel} htmlFor="lead-value">Estimated value (₹ a year)</label>
                    <input
                      key={`${lead._id}-value`}
                      id="lead-value"
                      className={styles.fieldInput}
                      inputMode="numeric"
                      defaultValue={lead.estimatedValue ?? ""}
                      onBlur={(e) => String(e.target.value) !== String(lead.estimatedValue ?? "") && handleFieldUpdate({ estimatedValue: e.target.value.replace(/\D/g, "") || null })}
                    />
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <span
                    className={drawerStyles.statusBadge}
                    style={{ borderColor: STATUS_COLORS[lead.status] }}
                  >
                    <span className={drawerStyles.statusDot} style={{ background: STATUS_COLORS[lead.status] }} />
                    {lead.status}
                  </span>
                  {lead.status === "Lost" && lead.lostReason && (
                    <span className={styles.emptyText} style={{ marginLeft: 10 }}>Reason: {lead.lostReason}</span>
                  )}
                </div>

                {isDistributorOrAdmin && !WON_LEAD_STATUSES.includes(lead.status) && (
                  <button
                    type="button"
                    className={styles.convertBtn}
                    style={{ marginTop: 14 }}
                    onClick={() => setShowConvertModal(true)}
                  >
                    Convert to Retailer
                  </button>
                )}
                {WON_LEAD_STATUSES.includes(lead.status) && lead.convertedRetailerId && (
                  <p className={styles.emptyText} style={{ marginTop: 10 }}>
                    Converted to <strong>{lead.convertedRetailerId.name}</strong> on{" "}
                    {new Date(lead.convertedAt).toLocaleDateString("en-IN")}
                    {lead.status === "Activated" && lead.activatedAt
                      ? `; first campaign live on ${new Date(lead.activatedAt).toLocaleDateString("en-IN")}`
                      : lead.status === "Converted"
                        ? "; becomes Activated when their first campaign goes live"
                        : ""}
                  </p>
                )}
              </section>

              <section className={drawerStyles.section}>
                <h3 className={drawerStyles.sectionTitle}>Notes</h3>
                <div className={styles.notesList}>
                  {(lead.notes || []).length === 0 ? (
                    <p className={styles.emptyText}>No notes yet.</p>
                  ) : (
                    lead.notes.map((note) => (
                      <div key={note._id} className={styles.noteCard}>
                        <div className={styles.noteMeta}>
                          <span className={styles.noteAuthor}>{note.authorName}</span>
                          <span>{new Date(note.createdAt).toLocaleString("en-IN")}</span>
                        </div>
                        <div className={styles.noteText}>{note.message}</div>
                      </div>
                    ))
                  )}
                </div>
                <div className={styles.noteForm}>
                  <textarea
                    className={styles.noteTextarea}
                    placeholder="Add a follow-up note..."
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.noteSubmitBtn}
                    disabled={!noteText.trim() || addNoteMutation.isPending}
                    onClick={handleAddNote}
                  >
                    {addNoteMutation.isPending ? "Adding..." : "Add"}
                  </button>
                </div>
              </section>

              <section className={drawerStyles.section}>
                <h3 className={drawerStyles.sectionTitle}>Timeline</h3>
                {(lead.timeline || []).length === 0 ? (
                  <p className={styles.emptyText}>No activity yet.</p>
                ) : (
                  <div className={styles.timeline}>
                    {[...lead.timeline].reverse().map((event) => (
                      <div key={event._id} className={styles.timelineItem}>
                        <div className={styles.timelineDot} />
                        <div className={styles.timelineBody}>
                          <span className={styles.timelineEvent}>{event.event.replace(/_/g, " ")}</span>
                          {event.detail && <span className={styles.timelineDetail}>{event.detail}</span>}
                          <span className={styles.timelineMeta}>
                            {event.actorName || "System"} · {new Date(event.createdAt).toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {lead && (
        <AddBusinessModal
          isOpen={showConvertModal}
          onClose={() => setShowConvertModal(false)}
          onCreated={handleConverted}
          initialValues={{
            storeName: lead.businessName,
            name: lead.ownerName,
            phoneNumber: lead.phone?.slice(-10) || "",
            email: lead.email || "",
          }}
        />
      )}
    </>
  );
}
