"use client";

import Link from "next/link";
import React, { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, CalendarClock, Gift, Mail, Maximize2, PartyPopper, QrCode, RefreshCw, ScanLine, Store, Trophy, UserRound } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { api } from "@/lib/luckyDraw/clientApi";
import { DYNAMIC_QR_PERIOD_MS } from "@/lib/luckyDraw/constants";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { formatDay } from "@/lib/luckyDraw/display";
import live from "./live.module.css";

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
  const poster = qr?.poster || null;
  const period = DYNAMIC_QR_PERIOD_MS / 1000;
  // Capped at one period: the tablet's clock can run a little behind the server's.
  const nextIn = qr ? Math.min(period, Math.max(0, Math.ceil((new Date(qr.refreshAt).getTime() - now) / 1000))) : 0;
  // The bar empties as the code's 30 seconds run out.
  const timeLeft = stale ? 0 : Math.min(1, nextIn / period);
  // Back to the draw's page, where the Live QR screen button is.
  const backHref = `/lucky-draws/${encodeURIComponent(campaignParam || "")}`;

  if (!campaignParam) {
    return (
      <div className={live.page}>
        <div className={live.notice}>
          <span className={live.noticeIcon}><QrCode size={26} aria-hidden="true" /></span>
          <strong>Open the live QR from a lucky draw</strong>
          <span>Open the draw, pick the store, then press Live QR screen.</span>
          <Link className={live.toolButton} href="/lucky-draws"><ArrowLeft size={16} aria-hidden="true" />Lucky draws</Link>
        </div>
      </div>
    );
  }

  return (
    <div className={live.page}>
      <div ref={screen} className={live.screen}>
        {/* Staff controls: small, top corners, hidden in full screen. */}
        <div className={live.tools}>
          <Link className={live.toolButton} href={backHref}><ArrowLeft size={16} aria-hidden="true" />Back</Link>
          <button type="button" className={live.toolButton} onClick={() => screen.current?.requestFullscreen?.()?.catch?.(() => {})}>
            <Maximize2 size={16} aria-hidden="true" />Full screen
          </button>
        </div>

        <div className={live.layout}>
          <div className={live.intro}>
            <span className={live.eyebrow}><Gift size={16} aria-hidden="true" />Lucky Draw</span>
            <h1 className={live.title}>{qr?.campaignName || "Lucky Draw"}</h1>
            {qr?.storeName && <span className={live.store}><Store size={16} aria-hidden="true" />{qr.storeName}</span>}
          </div>

          <div className={live.qrCard}>
            <div className={live.qrHead}>
              <p className={live.call}>Scan to enter</p>
              <span className={`${live.liveTag} ${stale ? live.liveTagWait : ""}`}><span className={live.liveDot} aria-hidden="true" />{stale ? "Updating" : "Live code"}</span>
            </div>
            <div className={live.qrFrame}>
              {qr ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className={`${live.qr} ${stale ? live.qrStale : ""}`} src={qr.dataUrl} alt="Lucky Draw entry QR code" />
                  {stale && <span className={live.qrOverlay}><RefreshCw size={22} aria-hidden="true" className={live.spin} />Getting a new code…</span>}
                </>
              ) : (
                <span className={live.qrLoading}>{error ? "Waiting for the QR…" : "Loading the QR…"}</span>
              )}
            </div>
            {qr && (
              <div className={live.timer} aria-live="off">
                <span className={live.timerText}>
                  <RefreshCw size={15} aria-hidden="true" />
                  {stale ? "Refreshing…" : <>New code in <strong>{nextIn}s</strong></>}
                </span>
                <span className={live.timerBar} aria-hidden="true"><span style={{ width: `${timeLeft * 100}%` }} /></span>
              </div>
            )}
          </div>

          <div className={live.details}>
            {poster?.grandPrize && (
              <div className={live.prize}>
                <span className={live.prizeIcon}><Trophy size={26} aria-hidden="true" /></span>
                <span className={live.prizeText}>
                  <span className={live.prizeLabel}>Win the Grand Prize</span>
                  <strong className={live.prizeName}>{poster.grandPrize}</strong>
                  {poster.grandPrizeValue > 0 && <span className={live.prizeWorth}>worth {formatINR(poster.grandPrizeValue)}</span>}
                  {poster.totalWinners > 1 && (
                    <span className={live.prizeMore}>
                      <strong>{formatNumber(poster.totalWinners)} prizes</strong>
                      {poster.totalValue > 0 && <> · {formatINR(poster.totalValue)} in total</>}
                    </span>
                  )}
                </span>
              </div>
            )}

            <ol className={live.steps}>
              <li><span className={live.stepNo}>1</span><span className={live.stepIcon}><ScanLine size={20} aria-hidden="true" /></span><span><strong>Scan the QR</strong><span>with your phone camera</span></span></li>
              <li><span className={live.stepNo}>2</span><span className={live.stepIcon}><UserRound size={20} aria-hidden="true" /></span><span><strong>Add your details</strong><span>name, WhatsApp and email</span></span></li>
              <li><span className={live.stepNo}>3</span><span className={live.stepIcon}><Mail size={20} aria-hidden="true" /></span><span><strong>Confirm by email</strong><span>and get your entry ID</span></span></li>
            </ol>

            {poster && (
              <p className={live.dates}>
                <span><CalendarClock size={16} aria-hidden="true" />Entries close <strong>{formatDay(poster.entriesClose)}</strong></span>
                <span className={live.datesDot} aria-hidden="true" />
                <span><PartyPopper size={16} aria-hidden="true" />Winners on <strong>{formatDay(poster.drawDate)}</strong></span>
              </p>
            )}
          </div>
        </div>

        <div className={live.brand}>
          <span>Powered by</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/horizontal_logo_white.webp" alt="ScratchX" width={94} height={26} />
        </div>

        {error && (
          <p className={live.error} role="alert"><AlertCircle size={16} aria-hidden="true" />{error} Trying again…</p>
        )}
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
