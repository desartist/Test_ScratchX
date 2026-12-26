"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AlertCircle, AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronDown, Megaphone, Store, Users } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import EntryReveal from "@/components/luckyDraw/EntryReveal";
import FollowUs from "@/components/customer/FollowUs";
import { focusFirstError } from "@/components/luckyDraw/focusFirstError";
import { levelIcon } from "@/components/luckyDraw/icons";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { formatDayTime } from "@/lib/luckyDraw/display";
import { GENDER_OPTIONS, billAmountError, blankQrEntryForm, isEmail, qrEntryBody, qrEntryFormErrors, qrFieldId } from "@/lib/luckyDraw/entryForm";
import { clearAccess, qrTokenInfo, readSavedAccess, saveAccess } from "@/lib/luckyDraw/qrClient";
import { IS_DEMO, DEMO_OTP_CODE } from "@/lib/demoMode";
import s from "./entry.module.css";

// Demo only: NEXT_PUBLIC_LUCKY_DRAW_DEMO_LOCATION="lat,lng" is used when the browser can't give a location
// (e.g. a desktop with no location fix). Leave it unset everywhere else.
const DEMO_LOCATION = (() => {
  const [latitude, longitude] = String(process.env.NEXT_PUBLIC_LUCKY_DRAW_DEMO_LOCATION || "").split(",").map(Number);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && process.env.NEXT_PUBLIC_LUCKY_DRAW_DEMO_LOCATION ? { latitude, longitude } : null;
})();

// Same wording as the scratch campaign scan page (app/(client)/scan/[campaignId]/page.js).
const LOCATION_ERRORS = {
  denied: { title: "Location permission needed", body: "We need your location to make sure you're at the store.", tip: "Tap 'Allow' when your browser asks, or enable it in your phone settings." },
  timeout: { title: "GPS is taking a moment", body: "We couldn't get your location in time — this sometimes happens indoors.", tip: "Try stepping outside briefly, then try again." },
  unsupported: { title: "Location not available", body: "Your browser doesn't support location services.", tip: "Try opening this page in Chrome or Safari." },
  unavailable: { title: "Can't detect your location", body: "Your GPS seems to be off or unavailable right now.", tip: "Enable location / GPS on your device and try again." },
};

/** Resolves { latitude, longitude, accuracy }; rejects with error.location = one of LOCATION_ERRORS. */
function getPosition() {
  return new Promise((resolve, reject) => {
    const fail = (code) => {
      if (DEMO_LOCATION) {
        resolve(DEMO_LOCATION);
        return;
      }
      const error = new Error(LOCATION_ERRORS[code].title);
      error.location = LOCATION_ERRORS[code];
      reject(error);
    };
    if (!navigator.geolocation) {
      fail("unsupported");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }),
      (err) => fail(err.code === 1 ? "denied" : err.code === 3 ? "timeout" : "unavailable"),
      { enableHighAccuracy: true, timeout: DEMO_LOCATION ? 5000 : 20000 },
    );
  });
}

const DEFAULT_HERO = "/lucky-draw/hero.webp";
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const year = new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone: "Asia/Kolkata" });
/** "24 Dec. 2026", as in the design. */
const drawDay = (value) => (value ? `${dayMonth.format(new Date(value))}. ${year.format(new Date(value))}` : "—");

function Banner({ message, location }) {
  if (location) {
    return (
      <div className={s.banner} role="alert">
        <AlertCircle size={16} aria-hidden="true" />
        <span><strong>{location.title}</strong>{location.body} {location.tip}</span>
      </div>
    );
  }
  if (!message) return null;
  return <p className={s.banner} role="alert"><AlertCircle size={16} aria-hidden="true" /><span>{message}</span></p>;
}

/** Why the entry form is not shown, in the customer's words. */
function closedMessage(campaign) {
  const now = Date.now();
  if (campaign.status === "cancelled") return "This Lucky Draw was cancelled by the store.";
  if (campaign.status === "suspended") return "This Lucky Draw isn’t available right now.";
  if (campaign.status === "paused") return "Entries are paused right now. Please check again later.";
  if (campaign.status === "ended" || new Date(campaign.endDate).getTime() < now) return `Entries closed on ${formatDayTime(campaign.endDate)}.`;
  if (new Date(campaign.startDate).getTime() > now) return `Entries open on ${formatDayTime(campaign.startDate)}.`;
  return "Entries aren’t open right now.";
}

/** "Lucky Draw Starts In": days / hrs / min / sec to the draw, then the date. Hidden once it has passed. */
function DrawCountdown({ date }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const at = new Date(date).getTime();
  if (!date || Number.isNaN(at) || at <= now) return null;
  const left = Math.floor((at - now) / 1000);
  const cells = [
    [Math.floor(left / 86400), "Days"],
    [Math.floor((left % 86400) / 3600), "Hrs"],
    [Math.floor((left % 3600) / 60), "Min"],
    [left % 60, "Sec"],
  ];
  return (
    <section className={s.countdown} aria-label="Time until the draw">
      <h2 className={s.countdownTitle}>Lucky Draw Starts In</h2>
      <div className={s.countdownCells}>
        {cells.map(([value, unit]) => (
          <span key={unit} className={s.countdownCell}>
            <strong className={s.countdownNum}>{String(value).padStart(2, "0")}</strong>
            <span className={s.countdownUnit}>{unit}</span>
          </span>
        ))}
      </div>
      <p className={s.countdownDate}>{drawDay(date)}</p>
    </section>
  );
}

function EntryPage() {
  const { campaignId } = useParams();
  const [campaign, setCampaign] = useState(null);
  const [loadError, setLoadError] = useState("");

  // QR check: phase is loading | no_token | needs_code | verified | scan_again | closed
  // qrToken is undefined until the URL has been read (null = no token in the link).
  const [qrToken, setQrToken] = useState(undefined);
  const [phase, setPhase] = useState("loading");
  const [phaseMessage, setPhaseMessage] = useState("");
  const [access, setAccess] = useState(null);
  const [staffCode, setStaffCode] = useState("");
  const [staffCodeError, setStaffCodeError] = useState("");

  // Steps: contact (mobile + email) → otp (emailed code) → details (name + consent) → ticket.
  // A phone that verified this customer for this shop in the last 30 days starts at "welcome".
  const [step, setStep] = useState("contact");
  const [verified, setVerified] = useState(null); // { verifiedToken, maskedMobile, maskedEmail } after the code
  const [viewTicket, setViewTicket] = useState(false);
  const [form, setForm] = useState(blankQrEntryForm);
  const [errors, setErrors] = useState({});
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpSentTo, setOtpSentTo] = useState("");
  // Where the last code went: "whatsapp" (to the mobile) or "email" (the old way, and the fallback).
  const [otpChannel, setOtpChannel] = useState("whatsapp");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState(null);
  const [entered, setEntered] = useState(null);
  const [already, setAlready] = useState(false);

  const loadCampaign = () =>
    api(`/api/customer/lucky-draw/campaigns/${campaignId}`).then((data) => {
      setCampaign(data);
      // "Welcome back": skip the mobile + code steps for a customer this phone remembers.
      if (data.rememberedCustomer) {
        setStep("welcome");
        setForm((f) => ({ ...f, customerName: data.rememberedCustomer.name || f.customerName }));
      }
      return data;
    });

  useEffect(() => {
    let cancelled = false;
    loadCampaign().catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
    // loadCampaign only reads campaignId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  useEffect(() => {
    setQrToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  useEffect(() => {
    if (step !== "otp") return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step]);

  // Decide the first step once the campaign and the URL are known.
  useEffect(() => {
    if (!campaign || qrToken === undefined || phase !== "loading") return;
    if (!campaign.takesQrEntries || !campaign.isOpen) {
      setPhase("closed");
      return;
    }
    const saved = readSavedAccess(campaignId, qrToken);
    if (saved) {
      setAccess(saved);
      setPhase("verified");
      return;
    }
    const info = qrTokenInfo(qrToken);
    if (!info) {
      setPhase("no_token");
      return;
    }
    if (info.kind === "printed") {
      setPhase("needs_code");
      return;
    }
    verify(null);
    // verify only depends on values already in state here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign, qrToken, phase, campaignId]);

  const qrInfo = qrTokenInfo(qrToken);
  const stores = campaign?.stores || [];
  // The store this customer scanned at; with one store, that store.
  const store =
    stores.find((x) => String(x.storeId) === String(access?.store?.storeId || qrInfo?.storeId)) || access?.store || (stores.length === 1 ? stores[0] : null);

  function scanAgain(message) {
    clearAccess(campaignId);
    setAccess(null);
    setVerified(null);
    setStep(campaign?.rememberedCustomer ? "welcome" : "contact");
    setPhaseMessage(message || "Please scan the store’s QR code again to enter.");
    setPhase("scan_again");
  }

  /** Branches on the API's error code; returns true when it handled the error. */
  function handleFlowError(err) {
    if (err.code === "VERIFY_AGAIN") {
      setVerified(null);
      setStep("contact");
      setError(err.message);
      return true;
    }
    if (err.code === "ALREADY_REGISTERED") {
      setAlready(true);
      clearAccess(campaignId);
      window.scrollTo?.({ top: 0, behavior: "smooth" });
      return true;
    }
    if (err.code === "SCAN_AGAIN" || err.code === "QR_EXPIRED" || err.code === "QR_INVALID" || err.code === "WRONG_STORE") {
      scanAgain(err.message);
      return true;
    }
    if (["NOT_OPEN", "NOT_STARTED", "ENDED", "COUNTER_ONLY", "STORE_INACTIVE"].includes(err.code)) {
      setPhaseMessage(err.message);
      setPhase("closed");
      return true;
    }
    return false;
  }

  async function verify(code) {
    setBusy(true);
    setStaffCodeError("");
    try {
      const result = await api("/api/customer/lucky-draw/verify", {
        method: "POST",
        body: { campaignId, token: qrToken, ...(code ? { staffOtp: code } : {}) },
      });
      const saved = { ...result, qrToken };
      saveAccess(campaignId, saved);
      setAccess(saved);
      setPhase("verified");
    } catch (err) {
      if (err.code === "STAFF_OTP_REQUIRED" || err.code === "STAFF_OTP_INVALID" || err.status === 429) {
        setPhase("needs_code");
        setStaffCodeError(err.code === "STAFF_OTP_REQUIRED" ? "" : err.message);
        window.requestAnimationFrame(() => document.getElementById("ld-staff-code")?.focus());
      } else if (!handleFlowError(err)) {
        setPhaseMessage(err.message);
        setPhase("scan_again");
      }
    } finally {
      setBusy(false);
    }
  }

  function submitStaffCode(event) {
    event.preventDefault();
    if (!/^\d{6}$/.test(staffCode)) {
      setStaffCodeError("Enter the 6-digit code from the store staff.");
      document.getElementById("ld-staff-code")?.focus();
      return;
    }
    verify(staffCode);
  }

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  };
  // The CTA stays grey until the form is right, so a filled-in field that is wrong says why on leaving it.
  const showFieldError = (key, message) => message && setErrors((e) => ({ ...e, [key]: message }));
  const customerFields = campaign?.customerFields || {};
  const emailRequired = campaign?.emailOtpRequired === true;
  // A code is needed to enter; it goes to WhatsApp when that is set up (the email is then optional).
  const codeRequired = campaign?.codeRequired ?? emailRequired;
  const whatsappCode = codeRequired && campaign?.codeChannel === "whatsapp";
  // One entry per bill: the form asks for the bill amount; another bill means scanning the QR again.
  const perBill = campaign?.entryRule === "one_per_bill";
  const minBill = Number(campaign?.minBillAmount) || 0;
  const inputClass = (key) => `${s.input} ${errors[key] ? s.inputError : ""}`;
  // Each step checks only its own fields (the same rules as the full form).
  const formErrors = (keys) => {
    const all = qrEntryFormErrors(form, { customerFields, emailRequired, perBill, minBillAmount: minBill });
    return Object.fromEntries(Object.entries(all).filter(([key]) => keys.includes(key)));
  };
  const CONTACT_KEYS = ["customerMobile", "customerEmail"];
  const ENTRY_KEYS = ["customerName", "billAmount", "gender", "dateOfBirth", "consent"];
  const remembered = campaign?.rememberedCustomer || null;
  // The CTA stays grey until the step is filled in, as in the design.
  const contactReady = /^\d{10}$/.test(form.customerMobile) && (emailRequired ? isEmail(form.customerEmail) : !form.customerEmail.trim() || isEmail(form.customerEmail));
  const entryReady =
    (step === "welcome" || form.customerName.trim().length >= 2) &&
    form.consent &&
    (!perBill || !billAmountError(form.billAmount, minBill)) &&
    (customerFields.gender !== "required" || !!form.gender) &&
    (customerFields.dateOfBirth !== "required" || !!form.dateOfBirth);

  async function participate(proof) {
    const position = campaign.requiresLocation ? await getPosition() : {};
    const result = await api("/api/customer/lucky-draw/participate", {
      method: "POST",
      body: { campaignId, accessToken: access.accessToken, ...qrEntryBody(form, { customerFields, perBill }), ...proof, ...position },
    });
    clearAccess(campaignId);
    setEntered({ ...result, customerMobile: result.customerMobile || form.customerMobile });
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  }

  async function sendCode() {
    const sent = await api("/api/customer/lucky-draw/otp", {
      method: "POST",
      body: { campaignId, accessToken: access.accessToken, customerMobile: form.customerMobile, customerEmail: form.customerEmail.trim() },
    });
    setOtpSentTo(sent.sentTo);
    setOtpChannel(sent.channel === "email" ? "email" : "whatsapp");
    setResendAt(Date.now() + sent.resendInSeconds * 1000);
    setNow(Date.now());
  }

  /** Step 1: mobile + email → the code goes to the email. */
  async function submitContact(event) {
    event.preventDefault();
    setError("");
    setLocationError(null);
    const found = formErrors(CONTACT_KEYS);
    setErrors(found);
    if (Object.keys(found).length) {
      window.requestAnimationFrame(() => focusFirstError(found, qrFieldId));
      return;
    }
    if (!codeRequired) {
      setStep("details");
      return;
    }
    setBusy(true);
    try {
      await sendCode();
      setOtp("");
      setOtpError("");
      setStep("otp");
      window.requestAnimationFrame(() => document.getElementById("ld-otp")?.focus());
    } catch (err) {
      if (!handleFlowError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** Step 2: the emailed code → verified, then name + consent. */
  async function submitOtp(event) {
    event.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(otp)) {
      setOtpError("Enter the 6-digit code we sent you.");
      document.getElementById("ld-otp")?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await api("/api/customer/lucky-draw/otp/verify", {
        method: "POST",
        body: { campaignId, accessToken: access.accessToken, customerMobile: form.customerMobile, customerEmail: form.customerEmail.trim(), code: otp },
      });
      setVerified(result);
      setStep("details");
      window.requestAnimationFrame(() => document.getElementById(qrFieldId("customerName"))?.focus());
    } catch (err) {
      if (err.code === "OTP_INVALID" || err.code === "OTP_EXPIRED") {
        setOtpError(err.message);
        document.getElementById("ld-otp")?.focus();
      } else if (!handleFlowError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** Step 3 (and "Welcome back"): name + consent → the entry. */
  async function submitEntry(event) {
    event.preventDefault();
    setError("");
    setLocationError(null);
    const found = formErrors(step === "welcome" ? ENTRY_KEYS.filter((k) => k !== "customerName") : ENTRY_KEYS);
    setErrors(found);
    if (Object.keys(found).length) {
      window.requestAnimationFrame(() => focusFirstError(found, qrFieldId));
      return;
    }
    setBusy(true);
    try {
      if (step === "welcome") await participate({ remembered: true });
      else await participate(verified ? { verifiedToken: verified.verifiedToken } : {});
    } catch (err) {
      if (err.location) setLocationError(err.location);
      else if (!handleFlowError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setOtpError("");
    try {
      await sendCode();
      setOtp("");
    } catch (err) {
      if (!handleFlowError(err)) setOtpError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** "Not you? Use a different number": forget the remembered customer on this phone. */
  async function notMe() {
    try {
      await api("/api/customer/lucky-draw/forget", { method: "POST" });
    } catch {
      // Forgetting is best effort; the form below asks for the number either way.
    }
    setCampaign((c) => ({ ...c, rememberedCustomer: null, myEntry: null }));
    setForm(blankQrEntryForm);
    setVerified(null);
    setErrors({});
    setStep("contact");
  }

  /** After "View Draw Details": back to the draw page, now showing this customer's ticket. */
  async function backToDraw() {
    setEntered(null);
    setViewTicket(false);
    setAccess(null);
    setPhase("no_token");
    setForm((f) => ({ ...blankQrEntryForm(), customerName: f.customerName }));
    try {
      await loadCampaign();
    } catch {
      // The draw page still shows; the ticket banner appears on the next load.
    }
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  }

  if (loadError) {
    return (
      <div className={s.page}>
        <div className={s.sheet} style={{ marginTop: 0, paddingTop: 32 }}>
          <h1 className={s.title}>We couldn&rsquo;t open this Lucky Draw</h1>
          <div style={{ marginTop: 16 }}><Banner message={loadError} /></div>
          <p className={s.lead}>Scan the store&rsquo;s QR code again, or ask the staff.</p>
        </div>
      </div>
    );
  }
  // A new entry: the campaign scratch card, then the confirmation with the Entry ID.
  if (entered) return <EntryReveal entered={entered} socialLinks={campaign?.socialLinks} onViewDetails={backToDraw} />;
  if (viewTicket && campaign?.myEntry) {
    return <EntryReveal entered={{ ...campaign.myEntry, customerMobile: null }} socialLinks={campaign.socialLinks} startRevealed onViewDetails={() => setViewTicket(false)} />;
  }
  if (!campaign) {
    return (
      <div className={s.page}>
        <div className={s.sheet} style={{ marginTop: 0, paddingTop: 32 }}><p className={s.loading}>Loading…</p></div>
      </div>
    );
  }

  const totalWinners = campaign.prizes.reduce((sum, p) => sum + (p.quantity || 1), 0);
  const termsHref = `/lucky-draw/${campaignId}/terms`;
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const place = store ? [store.city, store.state].filter(Boolean).join(", ") : stores.map((x) => x.city).filter(Boolean).filter((c, i, a) => a.indexOf(c) === i).join(", ");

  let main;
  if (already) {
    main = (
      <section className={s.success} role="status" aria-labelledby="ld-already">
        <span className={s.successIcon}><CheckCircle2 size={28} aria-hidden="true" /></span>
        <h2 className={s.successTitle} id="ld-already">You&rsquo;re already registered</h2>
        <p className={s.successText}>You have already registered for this Lucky Draw. Your entry is already confirmed.</p>
      </section>
    );
  } else if (!campaign.takesQrEntries || phase === "closed" || !campaign.isOpen) {
    main = <p className={s.notice}><AlertTriangle size={16} aria-hidden="true" /><span>{phaseMessage || closedMessage(campaign)}</span></p>;
  } else if (campaign.myEntry && !perBill) {
    // One entry per customer and this customer is in: their ticket shows above; nothing to fill in.
    main = (
      <section className={s.success} role="status" aria-labelledby="ld-already">
        <span className={s.successIcon}><CheckCircle2 size={28} aria-hidden="true" /></span>
        <h2 className={s.successTitle} id="ld-already">You&rsquo;re already in this draw</h2>
        <p className={s.successText}>Your ticket is confirmed. Good luck on the draw date!</p>
      </section>
    );
  } else if (phase === "loading" || (phase === "verified" && !access)) {
    main = <p className={s.loading}>Checking the QR code…</p>;
  } else if (phase === "no_token" || phase === "scan_again") {
    main = (
      <>
        <h2 className={s.sectionTitle}>Scan to Enter</h2>
        {phase === "scan_again" && <Banner message={phaseMessage} />}
        <p className={s.lead} style={{ marginTop: 0 }}>
          To register, scan the Lucky Draw QR code at the store: the printed code at the counter, or the code on the store&rsquo;s screen.
        </p>
      </>
    );
  } else if (phase === "needs_code") {
    main = (
      <form className={s.form} onSubmit={submitStaffCode} noValidate aria-labelledby="ld-code-title">
        <h2 className={s.sectionTitle} id="ld-code-title">Enter Store Code</h2>
        <p className={s.lead}>Ask the staff{store ? ` at ${store.storeName}` : ""} for a 6-digit code. It works once, for one minute.</p>
        <div className={s.field}>
          <label className={s.label} htmlFor="ld-staff-code">Store Code</label>
          <input
            id="ld-staff-code"
            className={`${s.input} ${s.codeInput} ${staffCodeError ? s.inputError : ""}`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="000000"
            value={staffCode}
            onChange={(e) => {
              setStaffCode(e.target.value.replace(/\D/g, ""));
              setStaffCodeError("");
            }}
            aria-invalid={!!staffCodeError}
          />
          {staffCodeError && <p className={s.error} role="alert">{staffCodeError}</p>}
        </div>
        <button type="submit" className={s.cta} disabled={busy || staffCode.length !== 6}>{busy ? "Checking…" : "Continue"}</button>
      </form>
    );
  } else if (step === "otp") {
    main = (
      <form className={s.form} onSubmit={submitOtp} noValidate aria-labelledby="ld-otp-title">
        <h2 className={s.sectionTitle} id="ld-otp-title">{otpChannel === "whatsapp" ? "Verify Your Number" : "Verify Your Email"}</h2>
        {IS_DEMO ? (
          <p className={s.lead}>
            This is a demo, so no code is sent. Use the demo code <strong>{DEMO_OTP_CODE}</strong>.
          </p>
        ) : otpChannel === "whatsapp" ? (
          <p className={s.lead}>Enter the 6-digit code we sent on <strong>WhatsApp</strong> to <strong>{otpSentTo}</strong>.</p>
        ) : (
          <p className={s.lead}>Enter the 6-digit code sent to <strong>{otpSentTo || form.customerEmail}</strong>. Check your inbox (and spam).</p>
        )}
        <Banner message={error} location={locationError} />
        <div className={s.field}>
          <label className={s.label} htmlFor="ld-otp">Verification Code</label>
          <input
            id="ld-otp"
            className={`${s.input} ${s.codeInput} ${otpError ? s.inputError : ""}`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={otp}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, ""));
              setOtpError("");
            }}
            aria-invalid={!!otpError}
          />
          {otpError && <p className={s.error} role="alert">{otpError}</p>}
        </div>
        <button type="submit" className={s.cta} disabled={busy || otp.length !== 6}>{busy ? "Checking…" : "Verify"}</button>
        <div className={s.links}>
          <button type="button" className={s.link} onClick={() => setStep("contact")} disabled={busy}>
            <ArrowLeft size={14} aria-hidden="true" />Change details
          </button>
          <button type="button" className={s.link} onClick={resend} disabled={busy || resendIn > 0}>
            {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
          </button>
        </div>
      </form>
    );
  } else if (step === "contact") {
    main = (
      <form id="enter" className={s.form} onSubmit={submitContact} noValidate aria-labelledby="ld-enter-title">
        <span className={s.chip}><CheckCircle2 size={16} aria-hidden="true" />{perBill ? "1 entry per bill" : "Eligible for 1 entry"}</span>
        <h2 className={s.sectionTitle} id="ld-enter-title">Enter the Lucky Draw</h2>
        <Banner message={error} location={locationError} />
        <div className={s.field}>
          <label className={s.label} htmlFor={qrFieldId("customerMobile")}>Mobile Number</label>
          <div className={`${s.phone} ${errors.customerMobile ? s.inputError : ""}`}>
            <span className={s.dial}>
              <select aria-label="Country code" defaultValue="+91">
                <option value="+91">+91</option>
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </span>
            <input id={qrFieldId("customerMobile")} type="tel" inputMode="numeric" maxLength={10} placeholder="Enter mobile number" value={form.customerMobile} onChange={(e) => set("customerMobile", e.target.value.replace(/\D/g, ""))} autoComplete="tel-national" aria-invalid={!!errors.customerMobile} />
          </div>
          {errors.customerMobile && <p className={s.error} role="alert">{errors.customerMobile}</p>}
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor={qrFieldId("customerEmail")}>Email{!emailRequired && <span className={s.optional}> (optional)</span>}</label>
          <input id={qrFieldId("customerEmail")} className={inputClass("customerEmail")} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="your@email.com" value={form.customerEmail} onChange={(e) => set("customerEmail", e.target.value)} aria-invalid={!!errors.customerEmail} />
          {errors.customerEmail ? (
            <p className={s.error} role="alert">{errors.customerEmail}</p>
          ) : (
            emailRequired ? (
              <p className={s.hint}>We&rsquo;ll send a 6-digit code to this email.</p>
            ) : (
              whatsappCode && <p className={s.hint}>For your entry confirmation. The code comes on WhatsApp.</p>
            )
          )}
        </div>
        <button type="submit" className={s.cta} disabled={busy || !contactReady}>
          {busy ? "Sending Code…" : codeRequired ? "Get Verification Code" : "Continue"}
        </button>
        <p className={s.ctaNote}><Link href={termsHref} target="_blank" rel="noopener">Privacy Notice</Link></p>
      </form>
    );
  } else {
    // "details" (after the code) or "welcome" (a customer this phone remembers).
    const welcome = step === "welcome" && remembered;
    const firstName = welcome ? String(remembered.name || "").split(" ")[0] : "";
    main = (
      <form id="enter" className={s.form} onSubmit={submitEntry} noValidate aria-labelledby="ld-entry-title">
        <span className={s.chip}>
          <CheckCircle2 size={16} aria-hidden="true" />
          {welcome ? (perBill ? "1 entry per bill" : "Eligible for 1 entry") : "Mobile number verified"}
        </span>
        <h2 className={s.sectionTitle} id="ld-entry-title">{welcome ? `Welcome back${firstName ? `, ${firstName}` : ""}!` : "Complete Your Entry"}</h2>
        <Banner message={error} location={locationError} />
        {welcome ? (
          <>
            <div className={s.meCard}>
              <span className={s.meAvatar} aria-hidden="true"><Users size={18} /></span>
              <span className={s.meText}>
                <strong className={s.meName}>{remembered.name}</strong>
                <span className={s.meMobile}>+91 {remembered.maskedMobile}</span>
              </span>
              <CheckCircle2 className={s.meCheck} size={22} aria-label="Verified" />
            </div>
            <button type="button" className={`${s.link} ${s.notMe}`} onClick={notMe} disabled={busy}>Not you? Use a different number</button>
          </>
        ) : (
          <>
            <div className={s.field}>
              <label className={s.label} htmlFor={qrFieldId("customerName")}>Full Name</label>
              <input id={qrFieldId("customerName")} className={inputClass("customerName")} value={form.customerName} onChange={(e) => set("customerName", e.target.value)} maxLength={80} autoComplete="name" placeholder="Your full name" aria-invalid={!!errors.customerName} />
              {errors.customerName && <p className={s.error} role="alert">{errors.customerName}</p>}
            </div>
            <div className={s.meCard}>
              <span className={s.meText}>
                <span className={s.meMobileLabel}>Verified mobile number</span>
                <strong className={s.meName}>+91 {verified?.maskedMobile || form.customerMobile}</strong>
              </span>
              <CheckCircle2 className={s.meCheck} size={22} aria-label="Verified" />
            </div>
          </>
        )}
        {perBill && (
          <div className={s.field} style={{ marginTop: 16 }}>
            <label className={s.label} htmlFor={qrFieldId("billAmount")}>Bill Amount</label>
            <div className={`${s.phone} ${errors.billAmount ? s.inputError : ""}`}>
              <span className={s.dial} aria-hidden="true">₹</span>
              <input
                id={qrFieldId("billAmount")}
                inputMode="decimal"
                autoComplete="off"
                maxLength={10}
                placeholder="Amount on your bill"
                value={form.billAmount}
                onChange={(e) => set("billAmount", e.target.value.replace(/[^\d.]/g, ""))}
                onBlur={() => form.billAmount && showFieldError("billAmount", billAmountError(form.billAmount, minBill))}
                aria-invalid={!!errors.billAmount}
                aria-describedby="ld-bill-hint"
              />
            </div>
            {errors.billAmount ? (
              <p className={s.error} role="alert">{errors.billAmount}</p>
            ) : (
              <p className={s.hint} id="ld-bill-hint">
                Each bill is one entry{minBill > 0 ? ` (bills of ₹${minBill.toLocaleString("en-IN")} or more)` : ""}. Shop again? Scan the store QR with your new bill.
              </p>
            )}
          </div>
        )}
        {customerFields.gender && customerFields.gender !== "off" && (
          <div className={s.field} style={{ marginTop: 16 }}>
            <label className={s.label} htmlFor={qrFieldId("gender")}>Gender{customerFields.gender === "required" ? "" : " (optional)"}</label>
            <select id={qrFieldId("gender")} className={inputClass("gender")} value={form.gender} onChange={(e) => set("gender", e.target.value)} aria-invalid={!!errors.gender}>
              <option value="">Choose</option>
              {GENDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {errors.gender && <p className={s.error} role="alert">{errors.gender}</p>}
          </div>
        )}
        {customerFields.dateOfBirth && customerFields.dateOfBirth !== "off" && (
          <div className={s.field} style={{ marginTop: 16 }}>
            <label className={s.label} htmlFor={qrFieldId("dateOfBirth")}>Date of Birth{customerFields.dateOfBirth === "required" ? "" : " (optional)"}</label>
            <input id={qrFieldId("dateOfBirth")} className={inputClass("dateOfBirth")} type="date" max={new Date().toISOString().slice(0, 10)} value={form.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} autoComplete="bday" aria-invalid={!!errors.dateOfBirth} />
            {errors.dateOfBirth && <p className={s.error} role="alert">{errors.dateOfBirth}</p>}
          </div>
        )}
        <label id={qrFieldId("consent")} className={`${s.consent} ${errors.consent ? s.consentError : ""}`}>
          <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} aria-invalid={!!errors.consent} />
          <span className={s.box} aria-hidden="true">{form.consent && <Check size={14} strokeWidth={3} />}</span>
          <span>
            I agree to the Lucky Draw <Link href={termsHref} target="_blank" rel="noopener">participation terms</Link> and use of my details to manage this entry.
          </span>
        </label>
        <button type="submit" className={s.cta} disabled={busy || !entryReady}>{busy ? "Registering…" : "Confirm My Entry"}</button>
      </form>
    );
  }

  return (
    <div className={s.page}>
      {campaign.bannerUrl ? (
        // The owner's banner (New lucky draw → Basics), shown whole whatever its shape: the picture
        // itself in the middle, over a soft blurred copy that fills the sides.
        <div className={`${s.hero} ${s.heroCustom}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.heroBackdrop} src={campaign.bannerUrl} alt="" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.heroImage} src={campaign.bannerUrl} alt={campaign.name} />
        </div>
      ) : (
        <div className={s.hero}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={DEFAULT_HERO} alt="" />
        </div>
      )}
      <main className={s.sheet}>
        <div className={s.storeCard}>
          <span className={s.storeIcon}><Store size={20} aria-hidden="true" /></span>
          <span>
            <strong className={s.storeName}>{store ? store.storeName : stores.length > 1 ? `${stores.length} participating stores` : "Lucky Draw"}</strong>
            {place && <span className={s.storePlace}>{place}</span>}
          </span>
        </div>

        <h1 className={s.title}>{campaign.name}</h1>
        <div className={s.stats}>
          <div className={s.stat}>
            <span className={s.statIcon}><Users size={16} aria-hidden="true" /></span>
            <span className={s.statText}>
              <span className={s.statLabel}>Total</span>
              <strong className={s.statValue}>{formatNumber(totalWinners)} Winner{totalWinners === 1 ? "" : "s"}</strong>
            </span>
          </div>
          <span className={s.statDivider} aria-hidden="true" />
          <div className={s.stat}>
            <span className={s.statIcon}><Megaphone size={16} aria-hidden="true" /></span>
            <span className={s.statText}>
              <span className={s.statLabel}>Draw Date</span>
              <strong className={s.statValue}>{drawDay(campaign.revealDate || campaign.drawDate)}</strong>
            </span>
          </div>
        </div>

        {campaign.myEntry && (
          <div className={s.ticketBanner}>
            <CheckCircle2 className={s.ticketBannerIcon} size={26} aria-hidden="true" />
            <span className={s.ticketBannerText}>
              <span className={s.ticketBannerLabel}>Your Ticket Number{campaign.myEntry.totalEntries > 1 ? ` (latest of ${campaign.myEntry.totalEntries})` : ""}</span>
              <strong className={s.ticketBannerCode}>{campaign.myEntry.entryCode || `#${campaign.myEntry.entryNumber}`}</strong>
            </span>
            <button type="button" className={s.link} onClick={() => setViewTicket(true)}>View My Ticket</button>
          </div>
        )}
        {campaign.myEntry && <DrawCountdown date={campaign.revealDate || campaign.drawDate} />}

        <section className={s.section}>{main}</section>

        <section className={`${s.section} ${s.prizeSection}`} aria-labelledby="ld-prizes-title">
          <h2 className={s.sectionTitle} id="ld-prizes-title">Win Exciting Prizes</h2>
          <ul className={s.prizes}>
            {campaign.prizes.map((prize) => {
              const Icon = levelIcon(prize.rank);
              const quantity = prize.quantity || 1;
              return (
                <li key={prize.rank} className={s.prize}>
                  <span className={s.prizeImage}>
                    {prize.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={prize.imageUrl} alt={prize.prizeDescription} />
                    ) : (
                      <Icon size={20} aria-hidden="true" />
                    )}
                  </span>
                  <span>
                    <strong className={s.prizeName}>{prize.prizeDescription}</strong>
                    <span className={s.prizeLevel}>{prize.level}</span>
                  </span>
                  <span className={s.prizeSide}>
                    <strong className={s.prizeValue}>{prize.prizeValue ? formatINR(prize.prizeValue) : "—"}</strong>
                    <span className={s.prizeCount}>{formatNumber(quantity)} winner{quantity === 1 ? "" : "s"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <FollowUs links={campaign.socialLinks} className={s.followUs} />
      </main>
    </div>
  );
}

export default function LuckyDrawEntryPage() {
  return (
    <FlagGate>
      <EntryPage />
    </FlagGate>
  );
}
