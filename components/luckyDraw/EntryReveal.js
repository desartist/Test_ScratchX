"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, Clock, Mail, MessageCircle, ReceiptText, Store, UserRound } from "lucide-react";
import { CUSTOMER_WHATSAPP_UPDATES } from "@/lib/featureFlags";
import { formatDateTime } from "@/lib/luckyDraw/clientApi";
import { maskMobile } from "@/lib/luckyDraw/qrClient";
import CustomerPageShell from "@/components/customer/CustomerPageShell";
import { CustomerTicket } from "@/components/customer/CustomerTicket";
import styles from "./entryReveal.module.css";

// The scratch card of the campaign coupon page
// (app/customer/campaign/[campaignId]/coupons/[participationId]/page.js): a 280×360 card drawn at 2×
// so it stays crisp on phones; every measurement in the cover is scaled by `S`.
const SCRATCH_W = 280;
const SCRATCH_H = 360;
const SCRATCH_SCALE = 2;
const REVEAL_AT = 0.35; // 35% scratched reveals the rest

const GIFT_PATHS = [
  "M3 7h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z",
  "M4 12h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z",
  "M12 7C12 7 9.5 2 7 3.5C5.5 4.5 7 7 12 7Z",
  "M12 7C12 7 14.5 2 17 3.5C18.5 4.5 17 7 12 7Z",
];

/** The golden cover: stripes, gloss, a dashed frame, sparkles, the gift badge and "SCRATCH HERE". */
function drawScratchCover(ctx, W, H) {
  const S = W / SCRATCH_W;

  const base = ctx.createLinearGradient(0, 0, W * 0.6, H);
  base.addColorStop(0, "#ffcf47");
  base.addColorStop(0.52, "#ffab1f");
  base.addColorStop(1, "#ff8a00");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 10 * S;
  for (let x = -H; x < W; x += 20 * S) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + H, H);
    ctx.stroke();
  }
  ctx.restore();

  const gloss = ctx.createRadialGradient(W * 0.2, H * 0.1, 0, W * 0.2, H * 0.1, W * 0.7);
  gloss.addColorStop(0, "rgba(255,255,255,0.35)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 1.5 * S;
  ctx.setLineDash([6 * S, 5 * S]);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(12 * S, 12 * S, W - 24 * S, H - 24 * S, 14 * S);
  else ctx.rect(12 * S, 12 * S, W - 24 * S, H - 24 * S);
  ctx.stroke();
  ctx.restore();

  const sparkles = [[0.2, 0.2, 5], [0.8, 0.16, 4], [0.86, 0.72, 5], [0.16, 0.8, 4], [0.7, 0.88, 3]];
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  for (const [fx, fy, r] of sparkles) {
    const x = fx * W;
    const y = fy * H;
    const k = r * S;
    ctx.beginPath();
    ctx.moveTo(x, y - k);
    ctx.quadraticCurveTo(x, y, x + k, y);
    ctx.quadraticCurveTo(x, y, x, y + k);
    ctx.quadraticCurveTo(x, y, x - k, y);
    ctx.quadraticCurveTo(x, y, x, y - k);
    ctx.fill();
  }

  const cx = W / 2;
  const cy = H * 0.42;
  const R = 40 * S;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fill();
  ctx.lineWidth = 1.5 * S;
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.stroke();
  ctx.save();
  const icon = 40 * S;
  ctx.translate(cx - icon / 2, cy - icon / 2);
  ctx.scale(icon / 24, icon / 24);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  if (typeof Path2D !== "undefined") for (const d of GIFT_PATHS) ctx.fill(new Path2D(d));
  ctx.fillStyle = "rgba(239,140,0,0.55)";
  ctx.fillRect(11.1, 7, 1.8, 15);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(150,70,0,0.35)";
  ctx.shadowBlur = 4 * S;
  ctx.shadowOffsetY = 1 * S;
  ctx.fillStyle = "#fff";
  ctx.font = `800 ${17 * S}px poppins, system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillText("S C R A T C H   H E R E", cx, cy + R + 28 * S);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `600 ${11.5 * S}px poppins, system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillText("to reveal your ticket number", cx, cy + R + 50 * S);
}

/** Draws the cover and wires scratching (pointer events, along the finger's path). Returns a cleanup. */
function initScratchOverlay(canvas, onThreshold, onStart) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const W = canvas.width;
  const H = canvas.height;
  const brush = 30 * (W / SCRATCH_W);
  drawScratchCover(ctx, W, H);

  let isDown = false;
  let started = false;
  let triggered = false;
  let last = null;
  let strokes = 0;

  // Share already scratched away, sampled every 8th pixel (a 2× canvas is big).
  const clearedShare = () => {
    const { data } = ctx.getImageData(0, 0, W, H);
    let clear = 0;
    let total = 0;
    for (let i = 3; i < data.length; i += 32) {
      total += 1;
      if (data[i] < 50) clear += 1;
    }
    return clear / total;
  };
  const checkThreshold = () => {
    if (!triggered && clearedShare() >= REVEAL_AT) {
      triggered = true;
      onThreshold();
    }
  };
  const eraseTo = (p) => {
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "#000";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brush * 2;
    ctx.beginPath();
    ctx.moveTo((last || p).x, (last || p).y);
    ctx.lineTo(p.x + 0.01, p.y);
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
    last = p;
    strokes += 1;
    if (strokes % 4 === 0) checkThreshold();
  };
  const toPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) * W) / rect.width, y: ((e.clientY - rect.top) * H) / rect.height };
  };

  const onDown = (e) => {
    e.preventDefault();
    isDown = true;
    canvas.setPointerCapture?.(e.pointerId);
    if (!started) {
      started = true;
      onStart?.();
    }
    last = null;
    eraseTo(toPos(e));
  };
  const onMove = (e) => {
    if (!isDown) return;
    e.preventDefault();
    eraseTo(toPos(e));
  };
  const onUp = () => {
    if (isDown) checkThreshold();
    isDown = false;
    last = null;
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
      <div className={styles.storeText}>
        <div className={styles.storeName}>{storeName || "Store"}</div>
        {campaignName && <div className={styles.campaignTag}>{campaignName}</div>}
      </div>
    </div>
  );
}

const rupees = (value) => `₹${Number(value).toLocaleString("en-IN")}`;

/**
 * Right after the entry is saved: the campaign coupon page's scratch card for the Lucky Draw.
 * Scratch the golden card (or "Reveal without scratching"); then the light reward page
 * (CustomerPageShell, as on the Instant Win claim screens): the ticket with the ticket number on the
 * orange part and the draw date and Copy on the stub; under it the confirmation, the entry details
 * (with the bill amount in one-entry-per-bill draws) and what happens next.
 */
export default function EntryReveal({ entered, socialLinks = [], startRevealed = false, onViewDetails = null }) {
  const canvasRef = useRef(null);
  // startRevealed: "View My Ticket" opens straight on the ticket (no scratch, no confetti).
  const [revealed, setRevealed] = useState(startRevealed);
  const [animReady, setAnimReady] = useState(startRevealed);
  const [scratching, setScratching] = useState(false);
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
      confetti({ particleCount: 80, spread: 130, angle: 60, origin: { x: 0.05, y: 0.5 } });
      confetti({ particleCount: 80, spread: 130, angle: 120, origin: { x: 0.95, y: 0.5 } });
    }, 350);
  }, []);

  useEffect(() => {
    if (revealed || !canvasRef.current) return undefined;
    return initScratchOverlay(canvasRef.current, reveal, () => setScratching(true));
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
        <div className={styles.scratchBody}>
          <div className={styles.titleBlock}>
            <p className={styles.pageSubtitle}>✅ Entry Confirmed</p>
            <h1 className={styles.pageTitle}>Your Ticket Is Ready!</h1>
            <p className={styles.pageSubtitle}>Scratch to reveal your unique Lucky Draw ticket number.</p>
          </div>

          <div className={styles.scratchStage}>
            <div className={styles.scratchCardWrap}>
              {/* What shows through as the customer scratches. */}
              <div className={styles.scratchRevealBg} aria-hidden="true">
                <span className={styles.wonPill}>You&rsquo;re in!</span>
                <div className={styles.scratchRevealLabel}>Your Lucky Draw Ticket</div>
                <div className={styles.scratchRevealCode}>{code}</div>
              </div>
              <canvas
                ref={canvasRef}
                width={SCRATCH_W * SCRATCH_SCALE}
                height={SCRATCH_H * SCRATCH_SCALE}
                className={styles.scratchCanvas}
                role="img"
                aria-label="Scratch card: rub to reveal your ticket number"
              />
            </div>

            <p className={`${styles.scratchHint} ${scratching ? styles.scratchHintDone : ""}`}>
              <span className={styles.scratchHintIcon} aria-hidden="true">👆</span>
              Use your finger or mouse to scratch
            </p>
            <button type="button" className={styles.skip} onClick={reveal}>Reveal without scratching</button>
          </div>
        </div>
        <footer className={styles.scratchFooter}>Powered by <strong>ScratchX</strong></footer>
      </div>
    );
  }

  return (
    <CustomerPageShell footer={<>Powered by <strong>ScratchX</strong></>} storeName={entered.storeName || "Store"} storeLocation={entered.storeCity} socialLinks={socialLinks}>
      {/* Entry ticket: the ticket number on top, the draw date and Copy on the tear-off stub. */}
      <CustomerTicket
        animate={animReady}
        role="status"
        top={(
          <>
            <div className={styles.ticketLabel}>Your Lucky Draw Ticket</div>
            <div className={styles.ticketCode}>{code}</div>
            {entered.campaignName && <div className={styles.rewardName}>{entered.campaignName}</div>}
          </>
        )}
        stub={(
          <div className={styles.stubRow}>
            {entered.drawDate && (
              <div className={styles.stubDate}>
                <span className={styles.codeLabel}>Draw Date</span>
                <strong>{formatDateTime(entered.drawDate)}</strong>
              </div>
            )}
            <button type="button" className={styles.copyBtn} onClick={copy} aria-label={copied ? "Ticket number copied" : "Copy ticket number"}>{copied ? "Copied" : "Copy"}</button>
          </div>
        )}
      />

      <div className={styles.section}>
        <div className={styles.head}>
          <span className={styles.check} aria-hidden="true"><CheckSvg /></span>
          <h1 className={styles.title}>You&rsquo;re In!</h1>
          <p className={styles.sub}>Your Lucky Draw entry is confirmed.</p>
        </div>

        <dl className={styles.details}>
          {entered.customerName && (
            <Detail icon={UserRound} label="Name" value={entered.customerName} note={entered.customerMobile ? maskMobile(entered.customerMobile) : null} />
          )}
          <Detail icon={Store} label="Store" value={entered.storeName || "—"} note={entered.storeCity} />
          {Number(entered.billAmount) > 0 && <Detail icon={ReceiptText} label="Bill amount" value={rupees(entered.billAmount)} />}
          {entered.registeredAt && <Detail icon={Clock} label="Registered" value={formatDateTime(entered.registeredAt)} />}
        </dl>

        <section className={styles.next} aria-labelledby="ld-next-title">
          <h2 className={styles.nextTitle} id="ld-next-title"><CalendarClock size={17} aria-hidden="true" />What happens next</h2>
          <ol className={styles.steps}>
            <li><strong>Keep your ticket number</strong><span>Copy it or take a screenshot.</span></li>
            <li><strong>Wait for the draw</strong><span>The store may change the date. The draw page always shows the latest one.</span></li>
            <li><strong>If you win, we&rsquo;ll tell you</strong><span>On your mobile number or email, with how to collect your prize at the store.</span></li>
          </ol>
          <p className={styles.notWin}>Registering does not mean you have won a prize.</p>
        </section>
        {/* Only promise a channel that really sends: WhatsApp once its messages are live, else the email that just went. */}
        {(CUSTOMER_WHATSAPP_UPDATES || entered.emailSent) && (
          <p className={styles.updates}>
            {CUSTOMER_WHATSAPP_UPDATES ? <MessageCircle size={20} aria-hidden="true" /> : <Mail size={20} aria-hidden="true" />}
            We&rsquo;ll share your ticket and draw updates {CUSTOMER_WHATSAPP_UPDATES ? "on WhatsApp" : "by email"}.
          </p>
        )}
        {onViewDetails && (
          <button type="button" className={styles.viewDetails} onClick={onViewDetails}>View Draw Details</button>
        )}
      </div>
    </CustomerPageShell>
  );
}

/** One fact about the entry: icon, label, value, and a quieter second line. */
function Detail({ icon: Icon, label, value, note = null }) {
  return (
    <div className={styles.detail}>
      <span className={styles.detailIcon} aria-hidden="true"><Icon size={18} /></span>
      <dt>{label}</dt>
      <dd>{value}{note && <span>{note}</span>}</dd>
    </div>
  );
}

function CheckSvg() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5 10 17.5 19 7.5" />
    </svg>
  );
}
