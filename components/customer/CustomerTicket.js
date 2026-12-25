import React from "react";
import styles from "./CustomerTicket.module.css";

/**
 * The orange reward ticket from the Claim_Reward design: `top` on the orange
 * part, `stub` on the cream tear-off strip, notches where they meet.
 * `animate` pops it in (set it true shortly after mount).
 */
export function CustomerTicket({ top, stub, animate = false, className = "", ...rest }) {
  return (
    <div className={`${styles.ticket} ${animate ? styles.ticketIn : ""} ${className}`} {...rest}>
      <div className={styles.top}>{top}</div>
      <div className={styles.stub}>{stub}</div>
    </div>
  );
}

/** The row under the ticket, as wide as the ticket: something on the left, something on the right. */
export function TicketMeta({ left = null, right = null }) {
  if (!left && !right) return null;
  return (
    <div className={styles.meta}>
      {left || <span />}
      {right}
    </div>
  );
}
