"use client";

import Link from "next/link";
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, KeyRound, MonitorSmartphone, RefreshCw, Store } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import PageHead from "@/components/luckyDraw/PageHead";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import Sheet from "@/components/luckyDraw/Sheet";
import { drawIcon } from "@/components/luckyDraw/icons";
import { api } from "@/lib/luckyDraw/clientApi";
import { DRAW_TYPE_LABEL, formatDayTime } from "@/lib/luckyDraw/display";
import styles from "../luckyDraws.module.css";
import desk from "./qrDesk.module.css";

const secondsLeft = (expiresAt, now) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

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
            <p className={desk.codeStore}>{code.storeName}</p>
            <p className={`${desk.code} ${expired ? desk.codeExpired : ""}`} aria-live="polite" aria-label={expired ? "Code expired" : `Code ${code.code.split("").join(" ")}`}>
              {spaced(code.code)}
            </p>
            <div className={desk.meter} aria-hidden="true"><span style={{ width: `${(left / 60) * 100}%` }} /></div>
            <p className={styles.muted} style={{ margin: 0 }} role="status">
              {expired ? "This code has expired. Create a new one for the customer." : `Works once, for ${left} more second${left === 1 ? "" : "s"}.`}
            </p>
          </>
        )}
        <p className={styles.hint} style={{ margin: 0 }}>
          Show this to one customer. They scan the printed QR code at this store, then type the code to start their entry.
        </p>
      </div>
    </Sheet>
  );
}

function DrawCard({ draw, highlight, onCode }) {
  const [storeId, setStoreId] = useState(draw.stores.length === 1 ? String(draw.stores[0].storeId) : "");
  const [storeError, setStoreError] = useState("");
  const needsStore = draw.stores.length > 1 && !storeId;
  const store = draw.stores.find((s) => String(s.storeId) === storeId);
  const liveHref = `/lucky-draws/qr/live?campaign=${draw._id}${storeId ? `&store=${storeId}` : ""}`;

  const guard = (event) => {
    if (!needsStore) return false;
    event?.preventDefault?.();
    setStoreError("Choose the store first.");
    return true;
  };

  return (
    <section className={`${styles.summaryCard} ${desk.drawCard} ${highlight ? desk.highlight : ""}`} aria-label={draw.name}>
      <div className={desk.drawHead}>
        <span className={styles.rowIcon}>{React.createElement(drawIcon(draw.drawType), { size: 20, "aria-hidden": true })}</span>
        <div>
          <h2>{draw.name}</h2>
          <p>{DRAW_TYPE_LABEL[draw.drawType]} · entries close {formatDayTime(draw.endDate)}</p>
        </div>
      </div>
      {draw.stores.length > 1 ? (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`ld-desk-store-${draw._id}`}>Store</label>
          <SelectMenu
            id={`ld-desk-store-${draw._id}`}
            value={storeId}
            placeholder="Choose the store"
            invalid={!!storeError}
            options={draw.stores.map((s) => ({ value: String(s.storeId), label: s.storeName, icon: Store }))}
            onChange={(value) => {
              setStoreId(value);
              setStoreError("");
            }}
          />
          {storeError && <p className={styles.fieldError} role="alert"><AlertCircle size={14} aria-hidden="true" />{storeError}</p>}
        </div>
      ) : (
        <p className={styles.muted} style={{ margin: 0 }}>{store?.storeName}</p>
      )}
      <div className={desk.buttons}>
        <button type="button" className={styles.primaryButton} onClick={(e) => !guard(e) && onCode(draw, storeId)}>
          <KeyRound size={16} aria-hidden="true" />Customer code
        </button>
        <Link className={styles.secondaryButton} href={liveHref} onClick={guard}>
          <MonitorSmartphone size={16} aria-hidden="true" />Live QR screen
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

  return (
    <div className={`${styles.container} ${styles.containerCentered}`}>
      <div className={styles.column}>
        <PageHead title="Customer QR & codes" back={{ href: "/lucky-draws", label: "Lucky draws" }} />
        <p className={styles.muted} style={{ margin: 0 }}>
          Customers enter the lucky draw themselves by scanning your store&rsquo;s QR code and filling in their details. With the <strong>printed QR</strong>,
          give each customer a 6-digit code at the counter. Or put the <strong>live QR screen</strong> on a tablet or TV: it changes every 30 seconds, so no code is needed.
        </p>
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        {!draws && !error && <p className={styles.loading}>Loading…</p>}
        {draws && draws.length === 0 && (
          <div className={styles.empty}><p>No lucky draw is taking QR entries right now.</p></div>
        )}
        {ordered?.map((draw) => (
          <DrawCard key={draw._id} draw={draw} highlight={String(draw._id) === focus} onCode={(d, storeId) => setCoding({ draw: d, storeId })} />
        ))}
      </div>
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
