"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { formatDateTime } from "@/lib/luckyDraw/clientApi";
import { maskMobile } from "@/lib/luckyDraw/qrClient";
import styles from "./entryReveal.module.css";

const CARD_W = 300;
const CARD_H = 400;
const REVEAL_AT = 0.35; // as the campaign scratch card: 35% scratched reveals the rest

/**
 * The golden scratch layer, drawn and wired exactly like the campaign scratch card
 * (app/customer/campaign/[campaignId]/scratch/[participationId]/page.js). Returns a cleanup.
 */
function initScratchOverlay(canvas, onThreshold) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const W = canvas.width;
  const H = canvas.height;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, "#ffc107");
  grad.addColorStop(1, "#ff9800");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Glossy blobs: a fixed scatter, so the card looks the same every time.
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    ctx.arc((i * 83) % W, (i * 131) % H, ((i * 7) % 18) + 6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.font = "bold 13px sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("✦  SCRATCH HERE  ✦", W / 2, H / 2);

  let isDown = false;
  let triggered = false;

  const eraseAt = (x, y) => {
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, y, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    const { data } = ctx.getImageData(0, 0, W, H);
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 50) transparent++;
    if (!triggered && transparent / (W * H) >= REVEAL_AT) {
      triggered = true;
      onThreshold();
    }
  };

  const toCanvasPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) * W) / rect.width, y: ((e.clientY - rect.top) * H) / rect.height };
  };
  const onDown = (e) => {
    isDown = true;
    canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault();
    const p = toCanvasPos(e);
    eraseAt(p.x, p.y);
  };
  const onUp = () => {
    isDown = false;
  };
  const onMove = (e) => {
    if (!isDown) return;
    e.preventDefault();
    const p = toCanvasPos(e);
    eraseAt(p.x, p.y);
  };

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onUp);
  return () => {
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onUp);
    canvas.removeEventListener("pointerleave", onUp);
  };
}

function StoreHeader({ storeName, campaignName }) {
  const initials = (storeName || "Store")
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div className={styles.storeHeader}>
      <div className={styles.storeAvatar} aria-hidden="true">{initials}</div>
      <div>
        <div className={styles.storeName}>{storeName || "Store"}</div>
        {campaignName && <div className={styles.campaignTag}>{campaignName}</div>}
      </div>
    </div>
  );
}

const rupees = (value) => `₹${Number(value).toLocaleString("en-IN")}`;

/**
 * Right after the emailed code is accepted: the campaign scratch-card experience for the Lucky
 * Draw. Scratch the golden card (or "Reveal without scratching"), then the celebration screen
 * shows the Entry ID with Copy, the entry details (with the bill amount in one-entry-per-bill
 * draws), and that registering is not winning.
 */
export default function EntryReveal({ entered }) {
  const canvasRef = useRef(null);
  const [revealed, setRevealed] = useState(false);
  const [animReady, setAnimReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = entered.entryCode || `#${entered.entryNumber}`;

  const reveal = useCallback(async () => {
    setRevealed(true);
    setTimeout(() => setAnimReady(true), 80);
    window.scrollTo?.({ top: 0 });
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const { default: confetti } = await import("canvas-confetti");
    confetti({ particleCount: 220, spread: 100, origin: { y: 0.55 }, colors: ["#ffc107", "#ff9800", "#ff4757", "#2ed573", "#1e90ff", "#a29bfe"] });
    setTimeout(() => {
      confetti({ particleCount: 90, spread: 130, angle: 60, origin: { x: 0.05, y: 0.5 } });
      confetti({ particleCount: 90, spread: 130, angle: 120, origin: { x: 0.95, y: 0.5 } });
    }, 350);
  }, []);

  useEffect(() => {
    if (revealed || !canvasRef.current) return undefined;
    return initScratchOverlay(canvasRef.current, reveal);
  }, [revealed, reveal]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  if (!revealed) {
    return (
      <div className={styles.page}>
        <StoreHeader storeName={entered.storeName} campaignName={entered.campaignName} />
        <div className={styles.scratchTitleBlock}>
          <h1 className={styles.scratchTitle}>Scratch Your Card</h1>
          <p className={styles.scratchSub}>Reveal your Lucky Draw Entry ID</p>
        </div>
        <div className={styles.cardShell}>
          {/* What shows through as the customer scratches. */}
          <div className={styles.revealBg} aria-hidden="true">
            <div className={styles.revealBgCircle}><GiftSvg faint /></div>
            <div className={styles.revealBgText}>YOU&rsquo;RE IN</div>
          </div>
          <canvas ref={canvasRef} width={CARD_W} height={CARD_H} className={styles.scratchCanvas} aria-label="Scratch card: scratch to reveal your Entry ID" role="img" />
        </div>
        <p className={styles.hint}>Scratch the card to reveal your Entry ID!</p>
        <p className={styles.hint2}>Use finger or mouse to scratch</p>
        <button type="button" className={styles.skip} onClick={reveal}>Reveal without scratching</button>
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${styles.pageWarm}`}>
      <StoreHeader storeName={entered.storeName} campaignName={entered.campaignName} />

      <div className={styles.celebHero}>
        <div className={styles.celebEmoji} aria-hidden="true">🎉</div>
        <h1 className={styles.celebTitle}>You&rsquo;re In!</h1>
        <p className={styles.celebSub}>Your Lucky Draw entry is confirmed</p>
      </div>

      <div className={`${styles.rewardCard} ${animReady ? styles.rewardCardIn : ""}`} role="status">
        <div className={styles.rewardTop}>
          <div className={styles.rewardGiftCircle}><GiftSvg /></div>
          <div className={styles.rewardValue}>Lucky Draw Entry</div>
          {entered.campaignName && <div className={styles.rewardName}>{entered.campaignName}</div>}
          {entered.drawDate && <div className={styles.rewardDesc}>Winners announced on {formatDateTime(entered.drawDate)}</div>}
        </div>
        <div className={styles.couponZone}>
          <div className={styles.couponLabel}>Your Lucky Draw Entry ID</div>
          <div className={styles.couponRow}>
            <code className={styles.couponCode}>{code}</code>
            <button type="button" className={styles.copyBtn} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      </div>

      <div className={styles.infoCard}>
        {entered.customerName && (
          <div className={styles.infoRow}><span className={styles.infoLbl}>Name</span><span className={styles.infoVal}>{entered.customerName}</span></div>
        )}
        <div className={styles.infoRow}><span className={styles.infoLbl}>Store</span><span className={styles.infoVal}>{entered.storeName || "—"}</span></div>
        {entered.storeCity && (
          <div className={styles.infoRow}><span className={styles.infoLbl}>Location</span><span className={styles.infoVal}>{entered.storeCity}</span></div>
        )}
        {Number(entered.billAmount) > 0 && (
          <div className={styles.infoRow}><span className={styles.infoLbl}>Bill amount</span><span className={styles.infoVal}>{rupees(entered.billAmount)}</span></div>
        )}
        {entered.registeredAt && (
          <div className={styles.infoRow}><span className={styles.infoLbl}>Registered</span><span className={styles.infoVal}>{formatDateTime(entered.registeredAt)}</span></div>
        )}
      </div>

      <p className={styles.notWin}>Registering does not mean you have won a prize.</p>
      <p className={styles.claimHint}>
        Keep this Entry ID for future reference. If you win, we&rsquo;ll contact you{entered.customerMobile ? ` at ${maskMobile(entered.customerMobile)}` : ""} and by email with a claim code to collect your prize at the store.
      </p>
    </div>
  );
}

/** The gift icon from the campaign scratch card; `faint` is the version under the scratch layer. */
function GiftSvg({ faint = false }) {
  const a = faint ? 0.45 : 0.9;
  const b = faint ? 0.38 : 0.85;
  const bow = faint ? 0.5 : 0.8;
  return (
    <svg width={faint ? 52 : 38} height={faint ? 52 : 38} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2" y="7" width="20" height="5" rx="1" fill={`rgba(255,255,255,${a})`} />
      <rect x="4" y="12" width="16" height="10" rx="1" fill={`rgba(255,255,255,${b})`} />
      <line x1="12" y1="7" x2="12" y2="22" stroke={faint ? "rgba(255,255,255,0.4)" : "rgba(239,158,27,0.55)"} strokeWidth={faint ? 1.5 : 2} />
      <path d="M12 7C12 7 9.5 2 7 3.5C5.5 4.5 7 7 12 7Z" fill={`rgba(255,255,255,${bow})`} />
      <path d="M12 7C12 7 14.5 2 17 3.5C18.5 4.5 17 7 12 7Z" fill={`rgba(255,255,255,${bow})`} />
    </svg>
  );
}
