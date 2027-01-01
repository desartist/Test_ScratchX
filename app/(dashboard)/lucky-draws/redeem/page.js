"use client";

import Link from "next/link";
import React, { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronLeft, Clock, Hash, KeyRound, ListChecks, Phone, Store, Ticket, UserRound } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { levelIcon } from "@/components/luckyDraw/icons";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { formatINR } from "@/lib/luckyDraw/calculator";
import { maskPhone, prizeLevelLabel } from "@/lib/luckyDraw/display";
import list from "../list.module.css";
import r from "./redeem.module.css";

/** A short title for each refusal the server gives, so staff see at a glance what went wrong. */
function problemTitle(message = "") {
  const m = message.toLowerCase();
  if (m.includes("already redeemed")) return "Already redeemed";
  if (m.includes("expired")) return "Claim code expired";
  if (m.includes("not found")) return "Claim code not found";
  if (m.includes("withdrawn")) return "Prize withdrawn";
  if (m.includes("hasn't claimed")) return "Customer hasn’t claimed yet";
  if (m.includes("store")) return "Not valid at this store";
  if (m.includes("enter the claim code")) return "Enter the claim code";
  return "Couldn’t redeem this code";
}

const tierClass = (rank) => r[`tier${Math.min(Number(rank) || 4, 4)}`];

function RedeemForm() {
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Prizes handed over since this page was opened, newest first.
  const [done, setDone] = useState([]);
  const input = useRef(null);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const redeemed = await api("/api/lucky-draws/redeem", { method: "POST", body: { claimCode: code.trim() } });
      setResult(redeemed);
      setDone((all) => [redeemed, ...all.filter((w) => w._id !== redeemed._id)].slice(0, 5));
      setCode("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const another = () => {
    setResult(null);
    setError("");
    input.current?.focus();
  };

  const PrizeIcon = result ? levelIcon(result.rank) : Ticket;

  return (
    <div className={list.container}>
      <Link href="/lucky-draws" className={r.back}><ChevronLeft size={16} aria-hidden="true" />Back</Link>
      <div className={list.header}>
        <div>
          <h1 className={list.title}>Redeem prizes</h1>
          <p className={list.subtitle}>Check a winner&rsquo;s claim code and hand over their prize</p>
        </div>
      </div>

      <div className={r.layout}>
        <div className={r.main}>
          {/* The code entry. */}
          <form className={r.card} onSubmit={submit} noValidate aria-labelledby="ld-redeem-title">
            <div className={r.cardHead}>
              <span className={r.headIcon}><KeyRound size={20} aria-hidden="true" /></span>
              <span>
                <h2 id="ld-redeem-title">Enter the claim code</h2>
                <span>The code from the winner&rsquo;s SMS or email, like SX-2K26-482125</span>
              </span>
            </div>
            <input
              ref={input}
              id="claim-code"
              aria-label="Claim code"
              className={`${r.codeInput} ${error ? r.codeInputError : ""}`}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""));
                if (error) setError("");
              }}
              placeholder="SX-2K26-482125"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="go"
              maxLength={16}
              aria-invalid={!!error}
              aria-describedby={error ? "ld-redeem-error" : undefined}
            />
            <button type="submit" className={r.primary} disabled={busy || code.trim() === ""}>
              <Ticket size={18} aria-hidden="true" />{busy ? "Checking…" : "Redeem prize"}
            </button>
          </form>

          {error && (
            <section className={`${r.card} ${r.problem}`} role="alert" id="ld-redeem-error">
              <span className={r.problemIcon}><AlertTriangle size={22} aria-hidden="true" /></span>
              <span>
                <strong>{problemTitle(error)}</strong>
                <span>{error}</span>
              </span>
            </section>
          )}

          {result && (
            <section className={`${r.card} ${r.success}`} role="status" aria-labelledby="ld-redeemed">
              <div className={r.successHead}>
                <span className={r.successIcon}><CheckCircle2 size={26} aria-hidden="true" /></span>
                <span>
                  <h2 id="ld-redeemed">Prize redeemed</h2>
                  <span>Hand the prize to the winner. This code can&rsquo;t be used again.</span>
                </span>
              </div>
              <div className={r.prize}>
                <span className={`${r.prizeIcon} ${tierClass(result.rank)}`}><PrizeIcon size={26} aria-hidden="true" /></span>
                <span className={r.prizeText}>
                  <span className={`${r.levelTag} ${tierClass(result.rank)}`}>{prizeLevelLabel(result.rank)}</span>
                  <strong>{result.prizeDescription}</strong>
                </span>
                {result.prizeValue ? <strong className={r.prizeValue}>{formatINR(result.prizeValue)}</strong> : null}
              </div>
              <div className={r.chips}>
                <span className={r.chip}><UserRound size={14} aria-hidden="true" />{result.customerName}</span>
                {result.customerPhone && <span className={r.chip}><Phone size={14} aria-hidden="true" />{maskPhone(result.customerPhone)}</span>}
                {result.entryCode && <span className={r.chip}><Hash size={14} aria-hidden="true" /><span className={r.mono}>{result.entryCode}</span></span>}
                {result.storeName && <span className={r.chip}><Store size={14} aria-hidden="true" />{result.storeName}</span>}
                <span className={r.chip}><Clock size={14} aria-hidden="true" />{formatDateTime(result.redeemedAt)}</span>
              </div>
              <button type="button" className={r.secondary} onClick={another}>Redeem another code</button>
            </section>
          )}
        </div>

        <aside className={r.side}>
          <section className={r.card} aria-labelledby="ld-redeem-check">
            <div className={r.cardHead}>
              <span className={`${r.headIcon} ${r.headIconBlue}`}><ListChecks size={20} aria-hidden="true" /></span>
              <span><h2 id="ld-redeem-check">Before you hand over</h2></span>
            </div>
            <ol className={r.steps}>
              <li><strong>Ask for the claim code</strong><span>It came by SMS or email when they won.</span></li>
              <li><strong>Check it&rsquo;s them</strong><span>The name and the last 4 digits of their mobile shown here should match.</span></li>
              <li><strong>Hand over the prize</strong><span>The code is used once; a second try is refused.</span></li>
            </ol>
          </section>

          {done.length > 0 && (
            <section className={r.card} aria-labelledby="ld-redeem-done">
              <div className={r.cardHead}>
                <span className={`${r.headIcon} ${r.headIconGreen}`}><CheckCircle2 size={20} aria-hidden="true" /></span>
                <span><h2 id="ld-redeem-done">Redeemed just now</h2></span>
              </div>
              <ul className={r.doneList}>
                {done.map((w) => {
                  const Icon = levelIcon(w.rank);
                  return (
                    <li key={w._id}>
                      <span className={`${r.doneIcon} ${tierClass(w.rank)}`}><Icon size={16} aria-hidden="true" /></span>
                      <span className={r.doneText}><strong>{w.prizeDescription}</strong><span>{w.customerName}</span></span>
                      <time dateTime={w.redeemedAt}>{formatDateTime(w.redeemedAt)}</time>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

export default function RedeemPage() {
  return (
    <FlagGate>
      <RedeemForm />
    </FlagGate>
  );
}
