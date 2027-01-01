"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/luckyDraw/clientApi";
import { LIVE_QR_POLL_MS } from "@/lib/luckyDraw/constants";
import { REQUEST_TIMEOUT_MS, SCANNED_NOTE_MS, STALE_AFTER_MS, screenProblem } from "@/lib/luckyDraw/liveScreen";

/**
 * The live QR of one draw at one store, for every screen that shows it (the store's Live QR screen
 * and the retailer's dashboard). Each code lets one customer in, so this asks the server every couple
 * of seconds whether the code was scanned, and gives the next one when it was. Screens open together
 * show the same code.
 *
 *   qr       the last answer: { dataUrl, qrCodeId, campaignName, storeName, poster, … } or null.
 *            dataUrl is null when no customer can enter now.
 *   problem  why there is no code (see screenProblem), or null
 *   stale    the server hasn't answered for a while: the code may be used, so never show it as current
 *   scanned  true for a moment after a customer scanned; the new code is already in `qr`
 *
 * Nothing is asked while the browser tab is hidden or `enabled` is false; it asks at once when shown again.
 */
export default function useLiveQr({ campaignId, storeId = null, enabled = true }) {
  const [qr, setQr] = useState(null);
  const [problem, setProblem] = useState(null);
  const [stale, setStale] = useState(false);
  const [scanned, setScanned] = useState(false);
  // Kept while `enabled` goes off and on, so a code scanned meanwhile is seen as scanned.
  const memory = useRef({ key: "", have: "", lastAnswer: 0 });

  useEffect(() => {
    if (!campaignId) return undefined;
    const key = `${campaignId}|${storeId || ""}`;
    if (memory.current.key !== key) {
      memory.current = { key, have: "", lastAnswer: Date.now() };
      setQr(null);
      setProblem(null);
      setStale(false);
      setScanned(false);
    }
    if (!enabled) return undefined;

    const known = memory.current;
    let timer;
    let noteTimer;
    let cancelled = false;
    let busy = false;
    let stopped = false;
    const checkStale = () => setStale(!!known.have && Date.now() - known.lastAnswer > STALE_AFTER_MS);

    const load = async () => {
      // One request at a time; none while nobody can see the page (it asks at once when shown again).
      if (busy || stopped || cancelled || document.visibilityState === "hidden") return;
      clearTimeout(timer);
      busy = true;
      let next = LIVE_QR_POLL_MS;
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
      try {
        const query = new URLSearchParams({ ...(storeId ? { store: storeId } : {}), ...(known.have ? { have: known.have } : {}) });
        const data = await api(`/api/lucky-draws/campaigns/${encodeURIComponent(campaignId)}/live-qr?${query}`, { signal: abort.signal });
        if (cancelled) return;
        if (data.changed) {
          known.have = data.qrCodeId;
          setQr(data);
          if (data.reason === "scanned") {
            setScanned(true);
            clearTimeout(noteTimer);
            noteTimer = setTimeout(() => setScanned(false), SCANNED_NOTE_MS);
          }
        }
        next = data.pollMs || next;
        known.lastAnswer = Date.now();
        setStale(false);
        setProblem(null);
      } catch (err) {
        if (cancelled) return;
        const found = screenProblem(err);
        if (found.kind !== "offline") {
          // The code is off the screen: ask for a whole new one when entries reopen.
          known.have = "";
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
    checkStale();
    load();
    const staleTimer = setInterval(checkStale, 1000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(noteTimer);
      setScanned(false);
      clearInterval(staleTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [campaignId, storeId, enabled]);

  return { qr, problem, stale, scanned };
}
