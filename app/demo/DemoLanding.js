"use client";
import React, { useEffect, useState, useSyncExternalStore } from "react";
import QRCode from "react-qr-code";
import styles from "./DemoLanding.module.css";

/**
 * The six demo cards. Business cards sign in as a demo Merchant and open a page; customer cards
 * open the public page of the newest live campaign (QR code + "Open on this device").
 */
export const DEMO_CARDS = [
  {
    key: "retailer",
    kind: "business",
    persona: "retailer",
    target: "/merchant-overview",
    title: "Retailer",
    subtitle: "Business Panel",
    image: "/demo/retailer.webp",
  },
  {
    key: "wholesaler",
    kind: "business",
    persona: "wholesaler",
    target: "/merchant-overview",
    title: "Wholesaler",
    subtitle: "Business Panel",
    image: "/demo/wholesaler.webp",
  },
  {
    key: "campaign",
    kind: "business",
    persona: "retailer",
    target: "/campaign",
    title: "Instant Win",
    subtitle: "Campaign Demo",
    image: "/demo/instant-win.webp",
  },
  {
    key: "lucky-draw",
    kind: "business",
    persona: "retailer",
    target: "/lucky-draws",
    title: "Lucky Draw",
    subtitle: "Campaign Demo",
    image: "/demo/lucky-draw.webp",
  },
  {
    key: "instant-win-customer",
    kind: "customer",
    campaign: "instantWin",
    title: "Instant Win (Cust.)",
    subtitle: "Customer Demo",
    image: "/demo/instant-win-customer.webp",
    sheetTitle: "Instant Win — customer view",
    sheetText: "What a shopper sees: scan the shop's QR code, pick a card, scratch and win.",
    emptyText: "There's no live Instant Win campaign yet. Create one and set it live, then come back here.",
    createCard: "campaign",
    createLabel: "Create an Instant Win campaign",
  },
  {
    key: "lucky-draw-customer",
    kind: "customer",
    campaign: "luckyDraw",
    title: "Lucky Draw (Cust.)",
    subtitle: "Customer Demo",
    image: "/demo/lucky-draw-customer.webp",
    sheetTitle: "Lucky Draw — customer view",
    sheetText: "What a shopper sees: scan, verify their number, scratch a ticket and join the draw.",
    emptyText: "There's no Lucky Draw open for entries yet. Create one and set it live, then come back here.",
    createCard: "lucky-draw",
    createLabel: "Create a Lucky Draw",
  },
];

const noSubscribe = () => () => {};
const browserOrigin = () => window.location.origin;
const serverOrigin = () => null;

function messageFor(status, body) {
  if (status === 401 || status === 403) return body?.error || "That access code isn't right.";
  if (status === 404) return "Demo sign-in isn't available right now.";
  if (status === 429) return body?.error || "Too many attempts. Please wait a minute and try again.";
  return body?.error || "Couldn't start the demo. Please try again.";
}

export default function DemoLanding({ locked, needsAccessCode, instantWinCampaignId, luckyDrawCampaignId }) {
  const [accessCode, setAccessCode] = useState("");
  const [starting, setStarting] = useState(null);
  const [error, setError] = useState(null);
  const [sheet, setSheet] = useState(null); // the customer card whose QR sheet is open
  // The QR must carry this site's absolute address. null on the server (and while hydrating),
  // the real origin in the browser — so the server and first client render match.
  const origin = useSyncExternalStore(noSubscribe, browserOrigin, serverOrigin);

  const customerPath = {
    instantWin: instantWinCampaignId ? `/scan/${instantWinCampaignId}` : null,
    // Not /lucky-draw/<id> directly: the entry page needs the store's live QR token, which
    // works for one customer — /demo/lucky-draw/<id> mints a fresh one and forwards (demo only).
    luckyDraw: luckyDrawCampaignId ? `/demo/lucky-draw/${luckyDrawCampaignId}` : null,
  };

  useEffect(() => {
    if (!sheet) return undefined;
    const onKey = (e) => e.key === "Escape" && setSheet(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  const signIn = async (card) => {
    if (needsAccessCode && !accessCode.trim()) {
      setError("Enter the demo access code first.");
      return;
    }
    setStarting(card.key);
    setError(null);
    try {
      const res = await fetch("/api/demo/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona: card.persona, accessCode: accessCode.trim() || undefined }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(messageFor(res.status, body));
        setStarting(null);
        return;
      }
      // A full page load, so the panel starts with the new session.
      window.location.assign(card.target);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setStarting(null);
    }
  };

  const open = (card) => {
    if (starting) return;
    if (card.kind === "customer") setSheet(card);
    else signIn(card);
  };

  const sheetPath = sheet ? customerPath[sheet.campaign] : null;
  const createFromSheet = () => {
    const target = DEMO_CARDS.find((c) => c.key === sheet.createCard);
    setSheet(null);
    signIn({ ...target, target: target.key === "lucky-draw" ? "/lucky-draws/new" : "/campaign/new" });
  };

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <img src="/horizontal_logo.webp" alt="ScratchX" className={styles.logo} />
      </header>

      <main className={styles.main}>
        <h1 className={styles.title}>Explore ScratchX</h1>
        <p className={styles.lead}>
          Experience business dashboards, reward campaigns, and customer journeys through interactive demos.
        </p>

        {locked && (
          <div className={styles.notice} role="status">
            That section isn&apos;t part of the demo. Pick one of the demos below.
          </div>
        )}

        {needsAccessCode && (
          <div className={styles.codeRow}>
            <label htmlFor="demo-access-code" className={styles.codeLabel}>Demo access code</label>
            <input
              id="demo-access-code"
              className={styles.codeInput}
              type="password"
              autoComplete="off"
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              placeholder="Enter the code you were given"
            />
          </div>
        )}

        {error && <div className={styles.error} role="alert">{error}</div>}

        <div className={styles.grid}>
          {DEMO_CARDS.map((card) => (
            <button
              key={card.key}
              type="button"
              className={styles.card}
              onClick={() => open(card)}
              disabled={starting !== null}
              aria-busy={starting === card.key}
            >
              <span className={styles.art}>
                <img src={card.image} alt="" className={styles.artImg} />
              </span>
              <span className={styles.cardTitle}>{card.title}</span>
              <span className={styles.cardSubtitle}>
                {starting === card.key ? "Starting…" : card.subtitle}
              </span>
            </button>
          ))}
        </div>
      </main>

      <footer className={styles.footer}>© Copyright 2026 | Powered by Desartist</footer>

      {sheet && (
        <div className={styles.backdrop} onClick={() => setSheet(null)}>
          <div
            className={styles.sheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby="demo-sheet-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className={styles.sheetClose} onClick={() => setSheet(null)} aria-label="Close">
              ×
            </button>
            <h2 id="demo-sheet-title" className={styles.sheetTitle}>{sheet.sheetTitle}</h2>
            {sheetPath ? (
              <>
                <p className={styles.sheetText}>
                  {sheet.sheetText} Scan this code with your phone&apos;s camera — no login needed.
                </p>
                <div className={styles.qrBox} aria-label="QR code for the customer demo">
                  {origin ? (
                    <QRCode value={`${origin}${sheetPath}`} size={176} level="M" />
                  ) : (
                    <div className={styles.qrPlaceholder} />
                  )}
                </div>
                <a className={styles.primaryBtn} href={sheetPath}>Open on this device</a>
              </>
            ) : (
              <>
                <p className={styles.sheetText}>{sheet.emptyText}</p>
                <button type="button" className={styles.primaryBtn} onClick={createFromSheet}>
                  {sheet.createLabel}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
