"use client";

import React from "react";
import Link from "next/link";
import { CheckCircle2, LogIn, Maximize2, PauseCircle, RefreshCw, Store, Ticket, CalendarClock } from "lucide-react";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import { dayLabel } from "@/lib/luckyDraw/addonText";
import { formatDayTime, istDay } from "@/lib/luckyDraw/display";
import styles from "./LuckyDrawQrCard.module.css";

/** Icon, "Lucky Draw QR", the draw's name (opens the draw) and what state it is in. */
function Head({ draw, pill, tone }) {
  return (
    <div className={styles.head}>
      <Ticket className={styles.ticket} size={34} strokeWidth={2} aria-hidden="true" />
      <h2 className={styles.title} id="ld-card-title">Lucky Draw QR</h2>
      <span className={`${styles.pill} ${styles[`pill_${tone}`] || ""}`} role="status"><span className={styles.dot} aria-hidden="true" />{pill}</span>
      <Link className={styles.name} href={`/lucky-draws/${draw.id}`} title={draw.name}>{draw.name}</Link>
    </div>
  );
}

/** In place of the QR: why there is none. */
function Message({ icon: Icon, title, text, children }) {
  return (
    <div className={styles.message}>
      <span className={styles.messageIcon}><Icon size={26} aria-hidden="true" /></span>
      <strong>{title}</strong>
      {text && <span>{text}</span>}
      {children}
    </div>
  );
}

/** Above the card, once: the owner just published this draw. */
export function JustPublished({ published, state }) {
  return (
    <p className={styles.published} role="status">
      <CheckCircle2 size={20} aria-hidden="true" />
      <span><strong>“{published.name}” is published.</strong>{state === "open" && !published.noEntries ? " Customers can scan this QR to enter." : ""}</span>
    </p>
  );
}

/**
 * How the dashboard's Lucky Draw QR card looks for an active draw. `card` is GET /api/lucky-draws/active,
 * `live` what useLiveQr gives; LuckyDrawQrCard loads both.
 */
export default function LuckyDrawQrCardView({ card, live = {}, storeId = null, onStore }) {
  const { state, draw, more } = card;

  const moreLine = more > 0 && (
    <Link className={styles.more} href="/lucky-draws">{more} more Lucky Draw{more === 1 ? " is" : "s are"} active</Link>
  );

  if (state === "scheduled") {
    return (
      <div className={styles.card}>
        <Head draw={draw} pill="Opens later" tone="info" />
        <hr className={styles.line} />
        <Message icon={CalendarClock} title={`Entries open on ${formatDayTime(draw.startDate)}`} text="The QR code shows here then." />
        {moreLine}
      </div>
    );
  }

  const { qr, problem, stale, scanned } = live;
  // Nobody can enter now, or nobody is signed in: say so where the code was. "Offline" keeps the code, dimmed.
  const stoppedBy = problem && problem.kind !== "offline" ? problem : null;
  const offline = stale || problem?.kind === "offline";
  const fullScreen = `/lucky-draws/qr/live?campaign=${encodeURIComponent(draw.id)}${storeId ? `&store=${encodeURIComponent(storeId)}` : ""}`;

  return (
    <div className={`${styles.card} ${styles.open}`}>
      <Head draw={draw} pill={stoppedBy ? (stoppedBy.action ? "No entries" : "Not open") : offline ? "Reconnecting…" : "Ready to scan"} tone={stoppedBy || offline ? "wait" : "ready"} />
      <hr className={styles.line} />
      {draw.stores.length > 1 && (
        <div className={styles.store}>
          <label htmlFor="ld-card-store">Store</label>
          <SelectMenu
            id="ld-card-store"
            value={storeId}
            options={draw.stores.map((s) => ({ value: s.storeId, label: s.city ? `${s.storeName}, ${s.city}` : s.storeName, icon: Store }))}
            onChange={onStore}
          />
        </div>
      )}
      <div className={styles.scan}>
        {stoppedBy ? (
          <Message icon={stoppedBy.kind === "signed_out" ? LogIn : PauseCircle} title={stoppedBy.title} text={stoppedBy.text}>
            {stoppedBy.kind === "signed_out" && <Link className={styles.button} href="/auth/login">Sign in again</Link>}
            {stoppedBy.action && <Link className={styles.button} href={stoppedBy.action.href}>{stoppedBy.action.label}</Link>}
          </Message>
        ) : (
          <>
            <p className={styles.call}>Scan to enter</p>
            <div className={styles.frame}>
              {qr?.dataUrl ? (
                <>
                  {/* The key restarts the fade for each new code. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img key={qr.qrCodeId} className={`${styles.qr} ${stale ? styles.qrStale : ""}`} src={qr.dataUrl} alt={`QR code to enter ${draw.name}`} />
                  {stale && <span className={styles.overlay}><RefreshCw size={22} className={styles.spin} aria-hidden="true" />Reconnecting…</span>}
                </>
              ) : (
                <span className={styles.loading}>{problem ? "Can’t connect. Trying again…" : "Loading the QR…"}</span>
              )}
            </div>
            <p className={`${styles.note} ${scanned ? styles.noteScanned : ""}`} role="status">
              {scanned ? <><CheckCircle2 size={18} aria-hidden="true" /><span><strong>Scanned!</strong> Next customer, scan the new code.</span></> : "A new code appears for the next entry."}
            </p>
          </>
        )}
      </div>
      {moreLine}
      <div className={styles.foot}>
        {draw.drawDate && <span className={styles.footItem}><CalendarClock size={21} aria-hidden="true" />Draw: {dayLabel(istDay(draw.drawDate))}</span>}
        {!stoppedBy?.action && <Link className={styles.footItem} href={fullScreen}><Maximize2 size={18} aria-hidden="true" />Full Screen</Link>}
      </div>
    </div>
  );
}
