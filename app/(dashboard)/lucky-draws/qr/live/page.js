"use client";

import Link from "next/link";
import React, { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CalendarClock, CheckCircle2, Gift, LogIn, Mail, Maximize2, MessageCircle, PartyPopper, PauseCircle, QrCode, RefreshCw, ScanLine, Store, Ticket, Trophy, UserRound } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { api } from "@/lib/luckyDraw/clientApi";
import { LIVE_QR_POLL_MS } from "@/lib/luckyDraw/constants";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { formatDay } from "@/lib/luckyDraw/display";
import { REQUEST_TIMEOUT_MS, SCANNED_NOTE_MS, STALE_AFTER_MS, screenProblem } from "@/lib/luckyDraw/liveScreen";
import live from "./live.module.css";

// The customer's steps, in the draw's own way of checking their number.
const CONFIRM_STEP = {
  whatsapp: { icon: MessageCircle, title: "Confirm on WhatsApp", text: "and get your entry ID", details: "your mobile number and name" },
  email: { icon: Mail, title: "Confirm by email", text: "and get your entry ID", details: "your mobile, email and name" },
};
const NO_CODE_STEP = { icon: Ticket, title: "Get your entry ID", text: "keep it for the draw", details: "your mobile number and name" };

/**
 * A store screen (tablet, TV or phone) showing the live QR. Each code lets one customer in, so the page
 * asks the server every couple of seconds whether its code was scanned and shows the next one when it was.
 * While the server can't be reached the old code is dimmed, never shown as current: it may be used.
 */
function LiveQrScreen() {
  const search = useSearchParams();
  const campaignParam = search.get("campaign");
  const storeParam = search.get("store");
  const [qr, setQr] = useState(null);
  const [problem, setProblem] = useState(null);
  const [stale, setStale] = useState(false);
  // A customer just scanned: shown for a moment, beside the new code (the next customer never waits).
  const [scanned, setScanned] = useState(false);
  const [canFullScreen, setCanFullScreen] = useState(false);
  const screen = useRef(null);

  // iPhones have no full screen for a page: no button that does nothing.
  useEffect(() => setCanFullScreen(document.fullscreenEnabled === true), []);

  useEffect(() => {
    if (!campaignParam) return undefined;
    let timer;
    let noteTimer;
    let cancelled = false;
    let busy = false;
    let stopped = false;
    let have = "";
    let lastAnswer = Date.now();
    const checkStale = () => setStale(!!have && Date.now() - lastAnswer > STALE_AFTER_MS);

    const load = async () => {
      // One request at a time; none while nobody can see the page (it asks at once when shown again).
      if (busy || stopped || cancelled || document.visibilityState === "hidden") return;
      clearTimeout(timer);
      busy = true;
      let next = LIVE_QR_POLL_MS;
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
      try {
        const query = new URLSearchParams({ ...(storeParam ? { store: storeParam } : {}), ...(have ? { have } : {}) });
        const data = await api(`/api/lucky-draws/campaigns/${encodeURIComponent(campaignParam)}/live-qr?${query}`, { signal: abort.signal });
        if (cancelled) return;
        if (data.changed) {
          have = data.qrCodeId;
          setQr(data);
          if (data.reason === "scanned") {
            setScanned(true);
            clearTimeout(noteTimer);
            noteTimer = setTimeout(() => setScanned(false), SCANNED_NOTE_MS);
          }
        }
        next = data.pollMs || next;
        lastAnswer = Date.now();
        setStale(false);
        setProblem(null);
      } catch (err) {
        if (cancelled) return;
        const found = screenProblem(err);
        if (found.kind !== "offline") {
          // The code is off the screen: ask for a whole new one when entries reopen.
          have = "";
          setQr((shown) => (shown ? { ...shown, dataUrl: null } : shown));
          setScanned(false);
          setStale(false);
        }
        setProblem(found);
        next = found.retryMs;
        stopped = next === null;
      } finally {
        clearTimeout(timeout);
        busy = false;
        if (!cancelled && !stopped) timer = setTimeout(load, next);
      }
    };

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      checkStale();
      load();
    };
    load();
    const staleTimer = setInterval(checkStale, 1000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(noteTimer);
      clearInterval(staleTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [campaignParam, storeParam]);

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

  const poster = qr?.poster || null;
  // Nobody can enter now, or nobody is signed in: say so where the code was.
  const stoppedBy = problem && problem.kind !== "offline" ? problem : null;
  const confirm = CONFIRM_STEP[poster?.codeChannel] || NO_CODE_STEP;
  const ConfirmIcon = confirm.icon;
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
          {canFullScreen && (
            <button type="button" className={live.toolButton} onClick={() => screen.current?.requestFullscreen?.()?.catch?.(() => {})}>
              <Maximize2 size={16} aria-hidden="true" />Full screen
            </button>
          )}
        </div>

        <div className={live.layout}>
          <div className={live.intro}>
            <span className={live.eyebrow}><Gift size={16} aria-hidden="true" />Lucky Draw</span>
            <h1 className={live.title}>{qr?.campaignName || "Lucky Draw"}</h1>
            {qr?.storeName && <span className={live.store}><Store size={16} aria-hidden="true" />{qr.storeName}</span>}
          </div>

          <div className={`${live.qrCard} ${scanned ? live.qrCardScanned : ""}`}>
            {stoppedBy ? (
              <div className={live.stopped} role="alert">
                <span className={live.stoppedIcon}>{stoppedBy.kind === "signed_out" ? <LogIn size={30} aria-hidden="true" /> : <PauseCircle size={30} aria-hidden="true" />}</span>
                <strong className={live.stoppedTitle}>{stoppedBy.title}</strong>
                {stoppedBy.text && <span className={live.stoppedText}>{stoppedBy.text}</span>}
                {stoppedBy.kind === "signed_out" && <Link className={live.signIn} href="/auth/login">Sign in again</Link>}
              </div>
            ) : (
              <>
                <div className={live.qrHead}>
                  <p className={live.call}>Scan to enter</p>
                  <span className={`${live.liveTag} ${stale ? live.liveTagWait : ""}`}><span className={live.liveDot} aria-hidden="true" />{stale ? "Offline" : "Live code"}</span>
                </div>
                <div className={live.qrFrame}>
                  {qr?.dataUrl ? (
                    <>
                      {/* The key restarts the fade for each new code. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img key={qr.qrCodeId} className={`${live.qr} ${stale ? live.qrStale : ""}`} src={qr.dataUrl} alt="Lucky Draw entry QR code" />
                      {stale && <span className={live.qrOverlay} role="alert"><RefreshCw size={22} aria-hidden="true" className={live.spin} />Reconnecting…</span>}
                    </>
                  ) : (
                    <span className={live.qrLoading}>{problem ? "Can’t connect. Trying again…" : "Loading the QR…"}</span>
                  )}
                </div>
                <p className={`${live.rule} ${scanned ? live.ruleScanned : ""}`} role="status">
                  {scanned ? (
                    <><CheckCircle2 size={20} aria-hidden="true" /><span><strong>Scanned!</strong> Next customer, scan the new code</span></>
                  ) : (
                    <><ScanLine size={18} aria-hidden="true" /><span>One entry per scan. The code then changes.</span></>
                  )}
                </p>
              </>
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
              <li><span className={live.stepNo}>2</span><span className={live.stepIcon}><UserRound size={20} aria-hidden="true" /></span><span><strong>Add your details</strong><span>{confirm.details}</span></span></li>
              <li><span className={live.stepNo}>3</span><span className={live.stepIcon}><ConfirmIcon size={20} aria-hidden="true" /></span><span><strong>{confirm.title}</strong><span>{confirm.text}</span></span></li>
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/horizontal_logo_white.webp" alt="ScratchX, powered by Desartist" width={120} height={38} />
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
