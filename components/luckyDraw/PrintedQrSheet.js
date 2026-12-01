"use client";

import Link from "next/link";
import React from "react";
import { Download, KeyRound, MapPin, MonitorSmartphone, Printer, ScanLine, Store } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import styles from "./printedQr.module.css";

const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Opens the QR as a simple counter poster in a new window and prints it. */
function printPoster({ dataUrl, drawName, storeName }) {
  const win = window.open("", "_blank", "width=720,height=900");
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(drawName)} – QR</title>
<style>
  @page { margin: 16mm; }
  /* The app font, as in app/globals.css: text in Afacad, numbers in the system font. */
  @font-face { font-family: 'Afacad'; font-style: normal; font-weight: 400 700; src: url(https://fonts.gstatic.com/s/afacad/v3/6NUX8FKMIQOGaw6agawKnu4MyQ.woff2) format('woff2'); unicode-range: U+0000-002B, U+002D, U+002F, U+003A-00FF, U+2000-206F; }
  body { margin: 0; font-family: 'Afacad', system-ui, -apple-system, "Segoe UI", sans-serif; color: #010f44; text-align: center; }
  .poster { max-width: 520px; margin: 24px auto; padding: 32px 28px; border: 3px solid #ef9e1b; border-radius: 28px; }
  .tag { display: inline-block; padding: 6px 16px; border-radius: 999px; background: #fff3e0; color: #b86e00; font-weight: 700; font-size: 14px; letter-spacing: 1px; text-transform: uppercase; }
  h1 { margin: 16px 0 4px; font-size: 30px; }
  .store { margin: 0; color: #637080; font-size: 17px; }
  img { width: 320px; height: 320px; margin: 22px auto 14px; display: block; }
  .scan { margin: 0; font-size: 22px; font-weight: 800; }
  .hint { margin: 6px 0 0; color: #637080; font-size: 15px; }
</style></head><body>
<div class="poster">
  <span class="tag">Lucky Draw</span>
  <h1>${escapeHtml(drawName)}</h1>
  ${storeName ? `<p class="store">${escapeHtml(storeName)}</p>` : ""}
  <img src="${dataUrl}" alt="QR code" />
  <p class="scan">Scan to enter</p>
  <p class="hint">Ask our staff for your 6-digit entry code</p>
</div>
<script>const img = document.querySelector('img'); const go = () => (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { window.focus(); window.print(); }); img.complete ? go() : img.addEventListener('load', go);</script>
</body></html>`);
  win.document.close();
  return true;
}

/**
 * The printed (counter) QR for one store: a store picker when the draw has several, the QR in a
 * poster frame as it will look at the counter, how customers use it, and Download / Print.
 */
export default function PrintedQrSheet({ qr, drawName, stores, store, busy = false, fileName, entriesOpen = false, liveHref = "", onCustomerCode, onPickStore, onClose }) {
  const place = [store?.city].filter(Boolean).join(", ");
  return (
    <Sheet
      isOpen={!!qr}
      title="Printed QR code"
      onClose={onClose}
      focusField={false}
      footer={
        qr && (
          <div className={styles.footer}>
            {/* Main action last: on desktop it sits on the right, on phones the sheet puts it on top. */}
            <button type="button" className={styles.secondary} onClick={() => printPoster({ dataUrl: qr.dataUrl, drawName, storeName: store?.storeName })}>
              <Printer size={18} aria-hidden="true" />Print
            </button>
            <a className={styles.primary} href={qr.dataUrl} download={fileName}>
              <Download size={18} aria-hidden="true" />Download {qr.format === "svg" ? "SVG" : "PNG"}
            </a>
          </div>
        )
      }
    >
      {qr && (
        <div className={styles.body}>
          {stores.length > 1 ? (
            <div className={styles.storePicker} role="radiogroup" aria-label="Store">
              {stores.map((s) => {
                const on = String(s.storeId) === String(store?.storeId);
                return (
                  <button
                    key={String(s.storeId)}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`${styles.storeChip} ${on ? styles.storeChipOn : ""}`}
                    onClick={() => !on && onPickStore(s.storeId)}
                    disabled={busy}
                  >
                    <Store size={15} aria-hidden="true" />
                    <span>{s.storeName}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            store && (
              <div className={styles.storeLine}>
                <span className={styles.storeIcon}><Store size={18} aria-hidden="true" /></span>
                <span>
                  <strong>{store.storeName}</strong>
                  {place && <small><MapPin size={12} aria-hidden="true" />{place}</small>}
                </span>
              </div>
            )
          )}

          {/* As it will look at the counter. */}
          <figure className={`${styles.poster} ${busy ? styles.posterBusy : ""}`}>
            <span className={styles.posterTag}>Lucky Draw</span>
            <figcaption className={styles.posterName}>{drawName}</figcaption>
            <div className={styles.qrFrame}>
              <span className={`${styles.corner} ${styles.tl}`} aria-hidden="true" />
              <span className={`${styles.corner} ${styles.tr}`} aria-hidden="true" />
              <span className={`${styles.corner} ${styles.bl}`} aria-hidden="true" />
              <span className={`${styles.corner} ${styles.br}`} aria-hidden="true" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.qr} src={qr.dataUrl} alt={`QR code for the lucky draw entry page${store ? `, ${store.storeName}` : ""}`} />
            </div>
            <p className={styles.posterScan}><ScanLine size={18} aria-hidden="true" />Scan to enter</p>
          </figure>

          <ol className={styles.steps}>
            <li>
              <span className={styles.stepNo}>1</span>
              <span><strong>Print it</strong> and keep it at the {store ? `${store.storeName} ` : ""}counter.</span>
            </li>
            <li>
              <span className={styles.stepNo}>2</span>
              <span><strong>The customer scans it</strong> with their phone camera.</span>
            </li>
            <li>
              <span className={styles.stepNo}>3</span>
              <span>
                <strong>Your staff give a 6-digit code</strong>{entriesOpen ? " (Customer code below)" : ""}. Codes work only at this store.
              </span>
            </li>
          </ol>

          {/* While entries are open: this store's code and live screen. */}
          {entriesOpen && (
            <div className={styles.tools}>
              <button type="button" className={styles.tool} onClick={onCustomerCode} disabled={busy}>
                <KeyRound size={17} aria-hidden="true" />Customer code
              </button>
              <Link href={liveHref} className={`${styles.tool} ${styles.toolBlue}`}>
                <MonitorSmartphone size={17} aria-hidden="true" />Live QR screen
              </Link>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
