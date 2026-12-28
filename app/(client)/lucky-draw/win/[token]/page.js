"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Clock, Gift, Lock, MessageCircle, Smartphone } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import CustomerPageShell from "@/components/customer/CustomerPageShell";
import { CustomerTicket } from "@/components/customer/CustomerTicket";
import { api } from "@/lib/luckyDraw/clientApi";
import styles from "./win.module.css";

// A Lucky Draw winner's prize page (physical draws). The link comes in the winner's message. They
// confirm their mobile with a 6-digit code sent on WhatsApp (or, if that can't be sent, the last 4
// digits of the number), which locks the link to this phone; then accept the terms, tap Claim and
// show the claimed screen at the store counter.

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const clockFmt = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const firstName = (name = "") => String(name).trim().split(/\s+/)[0] || "";
const inr = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

/** A ticking clock on the claimed screen, so staff can tell it is live and not a screenshot. */
function LiveClock() {
  const [now, setNow] = useState(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className={styles.clock} aria-label="Current time">{now ? clockFmt.format(now) : "--:--:--"}</span>;
}

function PrizeTicket({ card }) {
  const { prize } = card;
  return (
    <CustomerTicket
      animate
      className={styles.ticket}
      top={
        <>
          <span className={styles.levelPill}>{prize.label}</span>
          {prize.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={prize.imageUrl} alt="" className={styles.prizeImg} />
          ) : (
            <span className={styles.giftCircle}><Gift size={30} color="#fff" aria-hidden="true" /></span>
          )}
          <strong className={styles.prizeName}>{prize.description}</strong>
        </>
      }
      stub={
        <>
          {prize.value > 0 && <span className={styles.worth}>Worth {inr(prize.value)}/-</span>}
          <span className={styles.stubId}>Entry ID {card.entryCode}</span>
        </>
      }
    />
  );
}

function WinPage() {
  const { token } = useParams();
  const [card, setCard] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [last4, setLast4] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  // WhatsApp code: "idle" → "sent"; `fallback` when it couldn't be sent and the last 4 digits are used.
  const [codeStep, setCodeStep] = useState("idle");
  const [fallback, setFallback] = useState(false);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    api("/api/customer/lucky-draw/win/open", { method: "POST", body: { token } })
      .then(setCard)
      .catch((err) => setLoadError(err.message));
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (card?.state === "claimed") window.scrollTo(0, 0);
  }, [card?.state]);

  // Resend countdown.
  useEffect(() => {
    if (!resendAt) return undefined;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  const resendIn = Math.max(0, Math.ceil((resendAt - (tick || Date.now())) / 1000));

  async function sendCode() {
    setVerifyError("");
    setSending(true);
    try {
      const result = await api("/api/customer/lucky-draw/win/send-code", { method: "POST", body: { token } });
      if (result.verified) return load();
      if (result.method === "last4") {
        setFallback(true);
        return;
      }
      setCodeStep("sent");
      setCode("");
      setResendAt(Date.now() + (result.resendInSeconds || 30) * 1000);
      setTick(Date.now());
      window.requestAnimationFrame(() => document.getElementById("ld-win-code")?.focus());
    } catch (err) {
      if (err.code === "LOCKED_ELSEWHERE") setCard((c) => ({ ...c, lockedElsewhere: true }));
      else setVerifyError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    setVerifyError("");
    if (!/^\d{6}$/.test(code)) {
      setVerifyError("Enter the 6-digit code we sent on WhatsApp.");
      return;
    }
    setVerifying(true);
    try {
      setCard(await api("/api/customer/lucky-draw/win/verify", { method: "POST", body: { token, code } }));
    } catch (err) {
      if (err.code === "LOCKED_ELSEWHERE") setCard((c) => ({ ...c, lockedElsewhere: true }));
      else {
        if (err.code === "CODE_EXPIRED") setResendAt(0);
        setVerifyError(err.message);
      }
    } finally {
      setVerifying(false);
    }
  }

  async function verify(event) {
    event.preventDefault();
    setVerifyError("");
    if (!/^\d{4}$/.test(last4)) {
      setVerifyError("Enter the last 4 digits of your mobile number.");
      return;
    }
    setVerifying(true);
    try {
      setCard(await api("/api/customer/lucky-draw/win/verify", { method: "POST", body: { token, last4 } }));
    } catch (err) {
      if (err.code === "LOCKED_ELSEWHERE") setCard((c) => ({ ...c, lockedElsewhere: true }));
      else setVerifyError(err.message);
    } finally {
      setVerifying(false);
    }
  }

  async function claim() {
    setClaimError("");
    setClaiming(true);
    try {
      setCard(await api("/api/customer/lucky-draw/win/claim", { method: "POST", body: { token, acceptTerms: accepted } }));
    } catch (err) {
      setClaimError(err.message);
    } finally {
      setClaiming(false);
    }
  }

  if (!card) {
    return (
      <div className={styles.bare}>
        {loadError ? (
          <div className={styles.bareCard} role="alert">
            <span className={`${styles.badge} ${styles.badgeWarn}`}><AlertCircle size={26} aria-hidden="true" /></span>
            <strong>Link not valid</strong>
            <span>{loadError}</span>
          </div>
        ) : (
          <div className={styles.spinner} aria-busy="true" aria-label="Loading your prize" />
        )}
      </div>
    );
  }

  // Before the phone is confirmed.
  if (!card.verified) {
    return (
      <CustomerPageShell footer={<>Powered by <strong>ScratchX</strong></>} storeName={card.store.name} storeLocation={card.store.location}>
        <section className={styles.section}>
          {card.lockedElsewhere ? (
            <>
              <span className={`${styles.badge} ${styles.badgeWarn}`}><Lock size={24} aria-hidden="true" /></span>
              <h1 className={styles.title}>Opened on another phone</h1>
              <p className={styles.sub}>This prize link is already open on another phone. Ask the store for help.</p>
            </>
          ) : card.method === "whatsapp" && !fallback ? (
            <>
              <span className={styles.badge}><Gift size={26} aria-hidden="true" /></span>
              <h1 className={styles.title}>You have a prize waiting!</h1>
              <p className={styles.sub}>From <strong>{card.campaignName}</strong>. First, let&rsquo;s check it&rsquo;s you.</p>
              {codeStep === "idle" ? (
                <div className={styles.form}>
                  <p className={styles.label}>We&rsquo;ll send a 6-digit code on WhatsApp to the mobile number you entered with.</p>
                  {verifyError && <p className={styles.fieldError} role="alert">{verifyError}</p>}
                  <button type="button" className={styles.btn} onClick={sendCode} disabled={sending}>
                    {sending ? "Sending…" : <><MessageCircle size={18} aria-hidden="true" className={styles.btnIcon} />Send code on WhatsApp</>}
                  </button>
                  <p className={styles.note}><Lock size={12} aria-hidden="true" /> Your prize opens only on this phone.</p>
                </div>
              ) : (
                <form className={styles.form} onSubmit={verifyCode} noValidate>
                  <label htmlFor="ld-win-code" className={styles.label}>Enter the 6-digit code we sent on WhatsApp</label>
                  <input
                    id="ld-win-code"
                    className={`${styles.codeInput} ${verifyError ? styles.inputError : ""}`}
                    value={code}
                    onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setVerifyError(""); }}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    aria-invalid={!!verifyError}
                    aria-describedby={verifyError ? "ld-win-code-error" : undefined}
                  />
                  {verifyError && <p id="ld-win-code-error" className={styles.fieldError} role="alert">{verifyError}</p>}
                  <button type="submit" className={styles.btn} disabled={verifying || code.length !== 6}>{verifying ? "Checking…" : "Open my prize"}</button>
                  <button type="button" className={styles.linkBtn} onClick={sendCode} disabled={sending || resendIn > 0}>
                    {resendIn > 0 ? `Send a new code in ${resendIn}s` : sending ? "Sending…" : "Send a new code"}
                  </button>
                </form>
              )}
            </>
          ) : (
            <>
              <span className={styles.badge}><Gift size={26} aria-hidden="true" /></span>
              <h1 className={styles.title}>You have a prize waiting!</h1>
              <p className={styles.sub}>
                {fallback
                  ? "We couldn't send a WhatsApp code just now, so confirm the last 4 digits of your mobile instead."
                  : <>From <strong>{card.campaignName}</strong>. First, let&rsquo;s check it&rsquo;s you.</>}
              </p>
              <form className={styles.form} onSubmit={verify} noValidate>
                <label htmlFor="ld-last4" className={styles.label}>Last 4 digits of the mobile number you entered with</label>
                <div className={styles.digitsRow}>
                  <span className={styles.digitsPrefix} aria-hidden="true"><Smartphone size={16} />XXXXXX</span>
                  <input
                    id="ld-last4"
                    className={`${styles.digits} ${verifyError ? styles.inputError : ""}`}
                    value={last4}
                    onChange={(e) => { setLast4(e.target.value.replace(/\D/g, "").slice(0, 4)); setVerifyError(""); }}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    placeholder="••••"
                    autoFocus
                    aria-invalid={!!verifyError}
                    aria-describedby={verifyError ? "ld-last4-error" : undefined}
                  />
                </div>
                {verifyError && <p id="ld-last4-error" className={styles.fieldError} role="alert">{verifyError}</p>}
                <button type="submit" className={styles.btn} disabled={verifying}>{verifying ? "Checking…" : "Open my prize"}</button>
                <p className={styles.note}><Lock size={12} aria-hidden="true" /> Your prize opens only on this phone.</p>
              </form>
            </>
          )}
        </section>
      </CustomerPageShell>
    );
  }

  const shell = (content) => (
    <CustomerPageShell footer={<>Powered by <strong>ScratchX</strong></>} storeName={card.store.name} storeLocation={card.store.location} socialLinks={card.socialLinks}>
      {content}
    </CustomerPageShell>
  );

  if (card.state === "withdrawn" || card.state === "expired") {
    return shell(
      <section className={styles.section}>
        <span className={`${styles.badge} ${styles.badgeWarn}`}><Clock size={24} aria-hidden="true" /></span>
        <h1 className={styles.title}>{card.state === "expired" ? "This prize has expired" : "Prize not available"}</h1>
        <p className={styles.sub}>
          {card.state === "expired" ? `The time to claim it ended on ${dateFmt.format(new Date(card.expiresAt))}. ` : ""}
          Please contact {card.store.name} if you have any questions.
        </p>
      </section>,
    );
  }

  if (card.state === "claimed" || card.state === "collected") {
    const collected = card.state === "collected";
    return shell(
      <>
        <PrizeTicket card={card} />
        <section className={styles.section}>
          <span className={`${styles.badge} ${styles.badgeOk}`}><CheckCircle2 size={26} aria-hidden="true" /></span>
          <h1 className={styles.title}>{collected ? "Prize collected" : "Prize claimed"}</h1>
          <p className={styles.sub}>
            {collected
              ? `You collected this prize on ${dateFmt.format(new Date(card.redeemedAt))}. Enjoy!`
              : "Show this screen at the store counter to collect your prize."}
          </p>
          <div className={`${styles.counterCard} ${collected ? styles.counterCardDone : ""}`}>
            {!collected && <LiveClock />}
            <span className={styles.counterLabel}>Claim code</span>
            <strong className={styles.counterCode}>{card.claimCode}</strong>
            <dl className={styles.facts}>
              <div><dt>Winner</dt><dd>{card.customerName}</dd></div>
              <div><dt>Mobile</dt><dd>{card.maskedPhone}</dd></div>
              <div><dt>Prize</dt><dd>{card.prize.label}</dd></div>
              {card.claimedAt && <div><dt>Claimed</dt><dd>{dateTimeFmt.format(new Date(card.claimedAt))}</dd></div>}
            </dl>
          </div>
          {!collected && <p className={styles.note}>Collect before {dateFmt.format(new Date(card.expiresAt))}</p>}
        </section>
      </>,
    );
  }

  // Won, not claimed yet.
  return shell(
    <>
      <PrizeTicket card={card} />
      <section className={styles.section}>
        <h1 className={styles.title}>Congratulations{firstName(card.customerName) ? `, ${firstName(card.customerName)}` : ""}!</h1>
        <p className={styles.sub}>You won the <strong>{card.prize.label}</strong> in {card.campaignName}.</p>
        <dl className={`${styles.facts} ${styles.factsPlain}`}>
          <div><dt>Name</dt><dd>{card.customerName}</dd></div>
          <div><dt>Mobile</dt><dd>{card.maskedPhone}</dd></div>
          <div><dt>Entry ID</dt><dd>{card.entryCode}</dd></div>
          <div><dt>Claim before</dt><dd>{dateFmt.format(new Date(card.expiresAt))}</dd></div>
        </dl>
        <label className={styles.terms}>
          <input type="checkbox" checked={accepted} onChange={(e) => { setAccepted(e.target.checked); setClaimError(""); }} />
          <span>
            I accept the{" "}
            <a href={`/lucky-draw/${card.campaignId}/terms`} target="_blank" rel="noreferrer">terms and conditions</a>
          </span>
        </label>
        {claimError && <p className={styles.fieldError} role="alert">{claimError}</p>}
        <button type="button" className={styles.btn} disabled={!accepted || claiming} onClick={claim}>
          {claiming ? "Claiming…" : "Claim my prize"}
        </button>
      </section>
    </>,
  );
}

export default function WinnerPrizePage() {
  return (
    <FlagGate>
      <WinPage />
    </FlagGate>
  );
}
