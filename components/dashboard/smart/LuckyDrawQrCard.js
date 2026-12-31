"use client";

import React, { useEffect, useRef, useState } from "react";
import { useLuckyDrawCardQuery } from "@/hooks/queries/useLuckyDrawCardQuery";
import useLiveQr from "@/hooks/useLiveQr";
import { LUCKY_DRAW_ENABLED } from "@/lib/featureFlags";
import { forgetJustPublished, readJustPublished } from "@/lib/luckyDraw/justPublished";
import LuckyDrawQrCardView, { JustPublished } from "./LuckyDrawQrCardView";
import styles from "./LuckyDrawQrCard.module.css";

// Remembered on this device: which store's QR was chosen, and how the card looked last time, so its
// placeholder has the right height and the dashboard below doesn't jump.
const STORE_KEY = "ld-dashboard-store";
const STATE_KEY = "ld-dashboard-state";
const read = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private browsing: nothing is remembered.
  }
};

/** Whether the element can be seen, so the card asks for new codes only then. */
function useOnScreen(ref, watch) {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, watch]);
  return onScreen;
}

/**
 * The retailer's active Lucky Draw with its live QR, at the top of the dashboard; nothing at all
 * without an active draw. It loads on its own, so the rest of the dashboard is never affected.
 */
function QrCard() {
  const { data: card, error, refetch, isFetching } = useLuckyDrawCardQuery({
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    // Entries may open, or a draw be started on another device. The open QR has its own, faster check.
    refetchInterval: (query) => (query.state.data?.state === "open" ? false : 60 * 1000),
  });

  // Set when the owner just published this draw; said once, above its QR.
  const [published] = useState(readJustPublished);
  useEffect(() => forgetJustPublished(), []);

  const [lastState] = useState(() => (published ? "open" : read(STATE_KEY)));
  useEffect(() => {
    if (card?.state) write(STATE_KEY, card.state);
  }, [card?.state]);

  const [chosenStore, setChosenStore] = useState(() => read(STORE_KEY));
  const stores = card?.draw?.stores || [];
  const storeId = (stores.find((s) => s.storeId === chosenStore) || stores[0])?.storeId || null;

  const root = useRef(null);
  const onScreen = useOnScreen(root, card?.state);
  const live = useLiveQr({ campaignId: card?.state === "open" ? card.draw.id : null, storeId, enabled: onScreen });
  // Paused, ended or switched while the QR was showing: see what there is now.
  const closed = live.problem?.kind === "closed" || live.problem?.kind === "blocked";
  useEffect(() => {
    if (closed) refetch();
  }, [closed, refetch]);

  if (card?.state === "none") return null;
  // Not known yet, or could not load: only takes up space when there was an active draw last time.
  if (!card && !["open", "scheduled"].includes(lastState)) return null;
  if (!card && !error) {
    return <div className={`${styles.card} ${styles.placeholder} ${lastState === "open" ? styles.placeholderTall : ""}`} aria-busy="true" aria-label="Loading your Lucky Draw" />;
  }
  if (!card) {
    return (
      <div className={`${styles.card} ${styles.small}`}>
        <div className={styles.titles}>
          <h2 className={styles.title}>Lucky Draw QR</h2>
          <span className={styles.smallText} role="alert">Couldn&rsquo;t load your Lucky Draw.</span>
        </div>
        <button type="button" className={styles.button} onClick={() => refetch()} disabled={isFetching}>{isFetching ? "Trying…" : "Try again"}</button>
      </div>
    );
  }

  return (
    <section ref={root} aria-labelledby="ld-card-title">
      {published?.id === card.draw.id && <JustPublished published={published} state={card.state} />}
      <LuckyDrawQrCardView
        card={card}
        live={live}
        storeId={storeId}
        onStore={(id) => {
          setChosenStore(id);
          write(STORE_KEY, id);
        }}
      />
    </section>
  );
}

export default function LuckyDrawQrCard() {
  return LUCKY_DRAW_ENABLED ? <QrCard /> : null;
}
