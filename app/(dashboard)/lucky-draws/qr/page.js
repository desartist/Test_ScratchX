"use client";

import Link from "next/link";
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ChevronLeft, Clock, KeyRound, MonitorSmartphone, QrCode, RefreshCw, Store, Users } from "lucide-react";
import Badge from "@/components/dashboard/Badge";
import FlagGate from "@/components/luckyDraw/FlagGate";
import Sheet from "@/components/luckyDraw/Sheet";
import { drawIcon } from "@/components/luckyDraw/icons";
import { SkeletonCardList } from "@/components/ui/SkeletonCard";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_LABEL, formatDayTime } from "@/lib/luckyDraw/display";
import styles from "../luckyDraws.module.css";
import list from "../list.module.css";
import desk from "./qrDesk.module.css";

const secondsLeft = (expiresAt, now) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));

/** A 6-digit code for one customer at the printed QR: 60 seconds, once, this store only. */
function CodeSheet({ draw, storeId, onClose }) {
  const [code, setCode] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const generate = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setCode(await api(`/api/lucky-draws/campaigns/${draw._id}/store-otp`, { method: "POST", body: storeId ? { storeId } : {} }));
      setNow(Date.now());
    } catch (err) {
      setCode(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [draw._id, storeId]);

  useEffect(() => {
    generate();
  }, [generate]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = code ? secondsLeft(code.expiresAt, now) : 0;
  const expired = !!code && left === 0;
  const low = !expired && left <= 10;

  return (
    <Sheet
      isOpen
      title="Customer code"
      onClose={onClose}
      focusField={false}
      footer={
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose}>Done</button>
          <button type="button" className={styles.primaryButton} onClick={generate} disabled={busy}>
            <RefreshCw size={16} aria-hidden="true" />{busy ? "Creating…" : "New code"}
          </button>
        </div>
      }
    >
      <div className={desk.codeBox}>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        {code && (
          <>
            <span className={desk.codeStore}><Store size={14} aria-hidden="true" />{code.storeName}</span>
            <p className={`${desk.digits} ${expired ? desk.digitsExpired : ""}`} aria-live="polite" aria-label={expired ? "Code expired" : `Code ${code.code.split("").join(" ")}`}>
              {code.code.split("").map((digit, i) => (
                <span key={i} className={`${desk.digit} ${i === 3 ? desk.digitGap : ""}`} aria-hidden="true">{digit}</span>
              ))}
            </p>
            <div className={desk.timer}>
              <div className={`${desk.meter} ${low ? desk.meterLow : ""}`} aria-hidden="true"><span style={{ width: `${(left / 60) * 100}%` }} /></div>
              <p className={`${desk.timerText} ${low || expired ? desk.timerLow : ""}`} role="status">
                {expired ? "Expired. Create a new code for the customer." : <><Clock size={14} aria-hidden="true" />Works once · <strong>{left}s</strong> left</>}
              </p>
            </div>
          </>
        )}
        <ol className={desk.howTo}>
          <li>Show this code to <strong>one</strong> customer.</li>
          <li>They scan the printed QR at <strong>{code?.storeName || "this store"}</strong>.</li>
          <li>They type the code, then fill in their details.</li>
        </ol>
      </div>
    </Sheet>
  );
}

function DrawCard({ draw, highlight, onCode }) {
  const [storeId, setStoreId] = useState(draw.stores.length === 1 ? String(draw.stores[0].storeId) : "");
  const [storeError, setStoreError] = useState("");
  const needsStore = draw.stores.length > 1 && !storeId;
  const liveHref = `/lucky-draws/qr/live?campaign=${draw._id}${storeId ? `&store=${storeId}` : ""}`;
  const entries = draw.entryCount || 0;

  const guard = (event) => {
    if (!needsStore) return false;
    event?.preventDefault?.();
    setStoreError("Choose the store first.");
    return true;
  };

  return (
    <section className={`${desk.card} ${highlight ? desk.highlight : ""}`} aria-label={draw.name}>
      <div className={desk.cardHead}>
        <span className={desk.cardIcon}>{React.createElement(drawIcon(draw.drawType), { size: 22, "aria-hidden": true })}</span>
        <div className={desk.cardTitle}>
          <h2>{draw.name}</h2>
          <span>{DRAW_TYPE_LABEL[draw.drawType]}</span>
        </div>
        <Badge label="Entries open" variant="success" />
      </div>

      <div className={desk.meta}>
        <span><Clock size={15} aria-hidden="true" />Closes <strong>{formatDayTime(draw.endDate)}</strong></span>
        <span><Users size={15} aria-hidden="true" /><strong>{formatNumber(entries)}</strong> {entries === 1 ? "entry" : "entries"}</span>
      </div>

      <div className={desk.storePick}>
        <span className={desk.storeLabel} id={`ld-desk-store-${draw._id}`}>{draw.stores.length > 1 ? "Choose the store" : "Store"}</span>
        <div className={desk.storeChips} role={draw.stores.length > 1 ? "radiogroup" : undefined} aria-labelledby={`ld-desk-store-${draw._id}`}>
          {draw.stores.map((s) => {
            const value = String(s.storeId);
            const on = storeId === value;
            return draw.stores.length > 1 ? (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={on}
                className={`${desk.storeChip} ${on ? desk.storeChipOn : ""}`}
                onClick={() => {
                  setStoreId(value);
                  setStoreError("");
                }}
              >
                <Store size={14} aria-hidden="true" />{s.storeName}
              </button>
            ) : (
              <span key={value} className={`${desk.storeChip} ${desk.storeChipOn}`}><Store size={14} aria-hidden="true" />{s.storeName}</span>
            );
          })}
        </div>
        {storeError && <p className={styles.fieldError} role="alert"><AlertCircle size={14} aria-hidden="true" />{storeError}</p>}
      </div>

      <div className={desk.buttons}>
        <button type="button" className={desk.primary} onClick={(e) => !guard(e) && onCode(draw, storeId)}>
          <KeyRound size={18} aria-hidden="true" />Customer code
        </button>
        <Link className={desk.secondary} href={liveHref} onClick={guard}>
          <MonitorSmartphone size={18} aria-hidden="true" />Live QR screen
        </Link>
      </div>
    </section>
  );
}

function QrDesk() {
  const [draws, setDraws] = useState(null);
  const [error, setError] = useState("");
  const focus = useSearchParams().get("campaign");
  const [coding, setCoding] = useState(null);

  useEffect(() => {
    api("/api/lucky-draws/staff/draws?purpose=qr")
      .then(setDraws)
      .catch((err) => setError(err.message));
  }, []);

  // The draw the page was opened for (from the owner's draw page) comes first.
  const ordered = draws ? [...draws].sort((a, b) => (String(b._id) === focus) - (String(a._id) === focus)) : null;
  const back = focus ? { href: `/lucky-draws/${focus}`, label: "Back to the draw" } : { href: "/lucky-draws", label: "All lucky draws" };

  return (
    <div className={list.container}>
      <Link href={back.href} className={desk.back}><ChevronLeft size={16} aria-hidden="true" />{back.label}</Link>
      <div className={list.header}>
        <div>
          <h1 className={list.title}>Customer QR &amp; codes</h1>
          <p className={list.subtitle}>Customers enter your lucky draws themselves, from their own phone</p>
        </div>
      </div>

      {/* The two ways in, side by side instead of a paragraph. */}
      <div className={desk.ways}>
        <div className={desk.way}>
          <span className={desk.wayIcon}><KeyRound size={20} aria-hidden="true" /></span>
          <span>
            <strong>Printed QR + code</strong>
            <span>The customer scans the QR at your counter, then types a 6-digit code you create here. Each code works once, for 60 seconds.</span>
          </span>
        </div>
        <div className={desk.way}>
          <span className={`${desk.wayIcon} ${desk.wayIconBlue}`}><MonitorSmartphone size={20} aria-hidden="true" /></span>
          <span>
            <strong>Live QR screen</strong>
            <span>Show a QR on a tablet or TV. It changes every 30 seconds, so customers need no code.</span>
          </span>
        </div>
      </div>

      {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}

      {draws && draws.length > 0 && (
        <h2 className={desk.sectionTitle}>Open lucky draws <span>· {formatNumber(draws.length)}</span></h2>
      )}
      {!draws && !error ? (
        <div className={desk.grid}><SkeletonCardList count={2} lines={4} footer /></div>
      ) : draws && draws.length === 0 ? (
        <div className={desk.empty}>
          <span className={desk.emptyIcon}><QrCode size={26} aria-hidden="true" /></span>
          <strong>No lucky draw is taking entries right now</strong>
          <span>Draws show here while their entries are open.</span>
          <Link href="/lucky-draws" className={desk.secondary}>See all lucky draws</Link>
        </div>
      ) : (
        <div className={desk.grid}>
          {ordered?.map((draw) => (
            <DrawCard key={draw._id} draw={draw} highlight={draws.length > 1 && String(draw._id) === focus} onCode={(d, storeId) => setCoding({ draw: d, storeId })} />
          ))}
        </div>
      )}
      {coding && <CodeSheet draw={coding.draw} storeId={coding.storeId} onClose={() => setCoding(null)} />}
    </div>
  );
}

export default function LuckyDrawQrDeskPage() {
  return (
    <FlagGate>
      <Suspense fallback={null}>
        <QrDesk />
      </Suspense>
    </FlagGate>
  );
}
