"use client";
import React, { useState } from "react";
import styles from "./ExitDemoButton.module.css";

/**
 * "Exit demo" in the Merchant panel header on demo.thescratchx.com. Rendered only when IS_DEMO
 * (see DashboardLayout). Signs out; the logout lands on /auth/login, which the demo middleware
 * sends back to the demo landing page.
 */
export default function ExitDemoButton({ onExit }) {
  const [leaving, setLeaving] = useState(false);

  const exit = async () => {
    setLeaving(true);
    try {
      await onExit();
    } finally {
      setLeaving(false);
    }
  };

  return (
    <button
      type="button"
      className={styles.exit}
      onClick={exit}
      disabled={leaving}
      title="You're in the ScratchX demo (sample data). Leave it and go back to the demo page."
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </svg>
      <span>{leaving ? "Leaving…" : "Exit demo"}</span>
    </button>
  );
}
