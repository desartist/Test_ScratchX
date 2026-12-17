"use client";

// A plain modal for the network admin forms: title, body, and a footer with
// Cancel + one action. Escape and the backdrop close it.
import React, { useEffect } from "react";
import { X } from "lucide-react";
import styles from "./adminNetwork.module.css";

export default function AdminModal({ title, onClose, onSubmit, submitLabel, submitting = false, canSubmit = true, error, danger = false, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHead}>
          <h2>{title}</h2>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit && !submitting) onSubmit();
          }}
        >
          {children}
          {error && <div className={styles.error} role="alert">{error}</div>}
          <div className={styles.modalFoot}>
            <button type="button" className={styles.secondaryButton} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={danger ? styles.dangerButton : styles.primaryButton} disabled={!canSubmit || submitting}>
              {submitting ? "Please wait…" : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** status picks the colour; label (optional) replaces the text. */
export function StatusBadge({ status, label }) {
  return (
    <span className={`${styles.badge} ${styles[`badge_${status}`] || ""}`} style={label ? { textTransform: "none" } : undefined}>
      {label || status}
    </span>
  );
}

export function Field({ label, id, hint, children }) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {children}
      {hint && <p className={styles.hint}>{hint}</p>}
    </div>
  );
}
