"use client";
import React, { useState, useSyncExternalStore } from "react";
import QRCode from "react-qr-code";
import styles from "./DemoLanding.module.css";

/** The four signed-in demos: who they sign in as and where they start. */
export const DEMO_CARDS = [
  {
    key: "retailer",
    persona: "retailer",
    target: "/merchant-overview",
    title: "Retailer demo",
    text: "A retail shop with three stores: dashboard, campaigns, customers and analytics.",
  },
  {
    key: "wholesaler",
    persona: "wholesaler",
    target: "/merchant-overview",
    title: "Wholesaler demo",
    text: "A wholesale business running bulk-order scratch campaigns for its trade buyers.",
  },
  {
    key: "campaign",
    persona: "retailer",
    target: "/campaign",
    title: "Campaign demo",
    text: "Scratch-card campaigns in every state — draft, scheduled, live and ended. Create one too.",
  },
  {
    key: "lucky-draw",
    persona: "retailer",
    target: "/lucky-draws",
    title: "Lucky Draw demo",
    text: "Lucky draws from set-up to entries, live draw and prize redemption.",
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

export default function DemoLanding({ locked, needsAccessCode, journeyCampaignId }) {
  const [accessCode, setAccessCode] = useState("");
  const [starting, setStarting] = useState(null);
  const [error, setError] = useState(null);
  // The QR must carry this site's absolute address. null on the server (and while hydrating),
  // the real origin in the browser — so the server and first client render match.
  const origin = useSyncExternalStore(noSubscribe, browserOrigin, serverOrigin);

  const journeyPath = journeyCampaignId ? `/scan/${journeyCampaignId}` : null;

  const start = async (card) => {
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

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <img src="/horizontal_logo.webp" alt="ScratchX" className={styles.logo} />
        <span className={styles.badge}>Product demo</span>
      </header>

      <main className={styles.main}>
        <h1 className={styles.title}>See ScratchX in action</h1>
        <p className={styles.lead}>
          Pick a demo to explore. Everything here is sample data, and it resets every night.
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
            <section key={card.key} className={styles.card}>
              <h2 className={styles.cardTitle}>{card.title}</h2>
              <p className={styles.cardText}>{card.text}</p>
              <button
                type="button"
                className={styles.startBtn}
                onClick={() => start(card)}
                disabled={starting !== null}
              >
                {starting === card.key ? "Starting…" : "Start demo"}
              </button>
            </section>
          ))}

          <section className={`${styles.card} ${styles.journeyCard}`}>
            <div className={styles.journeyText}>
              <h2 className={styles.cardTitle}>Customer journey</h2>
              <p className={styles.cardText}>
                What a shopper sees: scan the shop&apos;s QR code, play the scratch card and win. No login
                needed — scan this code with your phone&apos;s camera.
              </p>
              {journeyPath ? (
                <a className={styles.secondaryBtn} href={journeyPath}>Open on this device</a>
              ) : (
                <p className={styles.muted}>The customer journey isn&apos;t set up yet.</p>
              )}
            </div>
            {journeyPath && (
              <div className={styles.qrBox} aria-label="QR code for the customer journey">
                {origin ? (
                  <QRCode value={`${origin}${journeyPath}`} size={148} level="M" />
                ) : (
                  <div className={styles.qrPlaceholder} />
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
