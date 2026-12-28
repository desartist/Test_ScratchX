import React from "react";
import FollowUs from "@/components/customer/FollowUs";
import styles from "./CustomerPageShell.module.css";

/**
 * The light customer page from the Claim_Reward design: purple banner, a store
 * card overlapping it, the screen's own content, the retailer's "Follow us"
 * row, and the ScratchX footer. Used by the Instant Win reward screens and the
 * Lucky Draw ticket and draw pages.
 *
 * `wide`: no 480px phone cap (the Lucky Draw draw page also runs on store TVs).
 * `footer`: replaces the footer line (the Lucky Draw pages say "Powered by ScratchX").
 * The --cr-* colours set here are available to everything inside.
 */
export default function CustomerPageShell({ storeName, storeLocation, socialLinks, wide = false, footer = null, className = "", children }) {
  return (
    <div className={`${styles.page} ${wide ? styles.wide : ""} ${className}`}>
      <div className={styles.banner} aria-hidden="true" />

      <div className={styles.storeCard}>
        <div className={styles.storeIcon} aria-hidden="true"><StoreSvg /></div>
        <div className={styles.storeText}>
          <div className={styles.storeName}>{storeName}</div>
          {storeLocation && <div className={styles.storeLocation}>{storeLocation}</div>}
        </div>
      </div>

      {children}

      <FollowUs links={socialLinks} className={styles.social} />

      <footer className={styles.footer}>
        {footer || <>© {new Date().getFullYear()} <strong>ScratchX</strong> - Powered by Desartist</>}
      </footer>
    </div>
  );
}

// Shop front icon for the store card
function StoreSvg() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 10v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9" />
      <path d="M3 6.5 4.5 4h15L21 6.5V8a2.5 2.5 0 0 1-4.5 1.5A2.5 2.5 0 0 1 12 9.5a2.5 2.5 0 0 1-4.5 0A2.5 2.5 0 0 1 3 8z" />
      <path d="M9.5 20v-4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V20" />
    </svg>
  );
}
