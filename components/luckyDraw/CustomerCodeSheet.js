"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, Clock, RefreshCw, Store } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import { api } from "@/lib/luckyDraw/clientApi";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import desk from "./customerCode.module.css";

const secondsLeft = (expiresAt, now) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));

/**
 * A 6-digit code for one customer at the printed QR: 60 seconds, once, this store only. Opened
 * from the draw page and the Printed QR popup.
 */
export default function CustomerCodeSheet({ campaignId, storeId, onClose }) {
  const [code, setCode] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const generate = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setCode(await api(`/api/lucky-draws/campaigns/${campaignId}/store-otp`, { method: "POST", body: storeId ? { storeId } : {} }));
      setNow(Date.now());
    } catch (err) {
      setCode(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [campaignId, storeId]);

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
