"use client";
import React, { useState } from "react";
import styles from "./DemoBanner.module.css";

/**
 * The slim bar across the top of the Merchant panel on demo.thescratchx.com. Rendered only
 * when IS_DEMO (see DashboardLayout). "Exit demo" signs out; the logout lands on /auth/login,
 * which the demo middleware sends back to the demo landing page.
 */
export default function DemoBanner({ onExit }) {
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
    <div className={styles.banner} role="status">
      <span className={styles.text}>
        <span className={styles.pill}>Demo</span>
        <span>Demo environment · sample data · resets every night</span>
      </span>
      <button type="button" className={styles.exit} onClick={exit} disabled={leaving}>
        {leaving ? "Leaving…" : "Exit demo"}
      </button>
    </div>
  );
}
