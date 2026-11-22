"use client";

import Link from "next/link";
import React, { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, Maximize2 } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { api } from "@/lib/luckyDraw/clientApi";
import styles from "../../luckyDraws.module.css";
import desk from "../qrDesk.module.css";

const RETRY_MS = 5000;

/**
 * A store screen (tablet / TV) showing the live QR. Every code is a signed token for this draw and
 * store that the server accepts for its 30 s period plus a short grace; the page fetches the next one
 * when the server says to (refreshAt). While a fetch fails the old code is dimmed, never shown as current.
 */
function LiveQrScreen() {
  const search = useSearchParams();
  const campaignParam = search.get("campaign");
  const storeParam = search.get("store");
  const [qr, setQr] = useState(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const screen = useRef(null);

  useEffect(() => {
    if (!campaignParam) return undefined;
    let timer;
    let cancelled = false;
    const load = async () => {
      try {
        const query = storeParam ? `?store=${encodeURIComponent(storeParam)}` : "";
        const data = await api(`/api/lucky-draws/campaigns/${encodeURIComponent(campaignParam)}/live-qr${query}`);
        if (cancelled) return;
        setQr(data);
        setError("");
        // Fetch the next code just after this period ends.
        timer = setTimeout(load, Math.max(1000, new Date(data.refreshAt).getTime() - Date.now() + 300));
      } catch (err) {
        if (cancelled) return;
        setError(err.message);
        timer = setTimeout(load, RETRY_MS);
      }
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [campaignParam, storeParam]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Keep a tablet's screen on while the QR is showing (where the browser allows it).
  useEffect(() => {
    let lock = null;
    const request = async () => {
      try {
        lock = await navigator.wakeLock?.request("screen");
      } catch {
        // Not supported or not allowed: the screen may dim; nothing else to do.
      }
    };
    request();
    const onVisible = () => document.visibilityState === "visible" && request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release?.().catch(() => {});
    };
  }, []);

  const stale = !!qr && now > new Date(qr.expiresAt).getTime();
  const nextIn = qr ? Math.max(0, Math.ceil((new Date(qr.refreshAt).getTime() - now) / 1000)) : 0;

  if (!campaignParam) {
    return (
      <div className={`${styles.container} ${styles.containerCentered}`}>
        <div className={styles.column}>
          <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />Open the live QR from the Lucky Draw QR page.</p>
          <Link className={styles.secondaryButton} href="/lucky-draws/qr">Back to Lucky Draw QR</Link>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div ref={screen} className={desk.screen}>
        {qr ? (
          <>
            <p className={desk.screenTitle}>{qr.campaignName || "Lucky Draw"}</p>
            <p className={desk.screenStore}>{qr.storeName}</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={`${desk.screenQr} ${stale ? desk.stale : ""}`} src={qr.dataUrl} alt="Lucky Draw entry QR code" />
            <p className={desk.screenCall}>Scan to enter the lucky draw</p>
            <p className={desk.screenTimer} aria-live="off">{stale ? "Getting a new code…" : `New code in ${nextIn}s`}</p>
          </>
        ) : (
          !error && <p className={styles.loading}>Loading…</p>
        )}
        {error && (
          <p className={styles.submitError} role="alert">
            <AlertCircle size={16} aria-hidden="true" />{error} Trying again…
          </p>
        )}
        <div className={desk.screenTools}>
          <Link className={styles.secondaryButton} href={`/lucky-draws/qr?campaign=${encodeURIComponent(campaignParam)}`}>
            <ArrowLeft size={16} aria-hidden="true" />Back
          </Link>
          <button type="button" className={styles.secondaryButton} onClick={() => screen.current?.requestFullscreen?.()?.catch?.(() => {})}>
            <Maximize2 size={16} aria-hidden="true" />Full screen
          </button>
        </div>
      </div>
    </div>
  );
}

export default function LuckyDrawLiveQrPage() {
  return (
    <FlagGate>
      <Suspense fallback={null}>
        <LiveQrScreen />
      </Suspense>
    </FlagGate>
  );
}
