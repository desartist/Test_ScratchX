"use client";

// Required "why" for a Super_Admin network change. The text is saved in the
// audit log with the change (the API rejects a blank reason).
import React from "react";
import styles from "./ReasonField.module.css";

export default function ReasonField({ id = "reason", value, onChange, placeholder = "Why are you making this change?", autoFocus = false }) {
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        Reason <span className={styles.note}>saved in the audit log</span>
      </label>
      <textarea
        id={id}
        className={styles.input}
        rows={2}
        maxLength={500}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
