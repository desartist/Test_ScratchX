"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  MapPin,
  MessageSquareText,
  QrCode,
  Radio,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import FieldError from "@/components/luckyDraw/FieldError";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import { focusFirstError } from "@/components/luckyDraw/focusFirstError";
import { drawIcon, levelIcon } from "@/components/luckyDraw/icons";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_LABEL, prizeLevelLabel, describeMinBill, formatDayTime } from "@/lib/luckyDraw/display";
import { GENDER_OPTIONS, blankQrEntryForm, qrEntryBody, qrEntryFormErrors, qrFieldId } from "@/lib/luckyDraw/entryForm";
import { clearAccess, maskMobile, qrTokenInfo, readSavedAccess, saveAccess } from "@/lib/luckyDraw/qrClient";
import ui from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import styles from "./page.module.css";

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

function DrawDate({ drawDate, previousDrawDate, live = false }) {
  if (!drawDate) return null;
  return (
    <p className={styles.drawDate}>
      <CalendarClock size={18} aria-hidden="true" />
      <span>
        {live ? "Winners revealed live on" : "Draw planned for"} <strong>{formatDateTime(drawDate)}</strong>
        {previousDrawDate && <span className={styles.wasDate}>Was {formatDateTime(previousDrawDate)}</span>}
      </span>
    </p>
  );
}

const Req = () => <span className={ui.required} aria-hidden="true">*</span>;
const Optional = () => <span className={ui.optional}> (optional)</span>;

function ErrorBanner({ message }) {
  if (!message) return null;
  return <p className={ui.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{message}</p>;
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

/** The success screen. Registration is not a win, and says so. */
function Registered({ entered, campaign, contactEmail }) {
  const live = campaign.drawType === "live_online";
  return (
    <section className={`${ui.summaryCard} ${ui.resultCard}`} role="status" aria-labelledby="ld-entered">
      <span className={ui.resultIcon}><CheckCircle2 size={28} aria-hidden="true" /></span>
      <h2 className={ui.summaryName} id="ld-entered">Congratulations!</h2>
      <p className={styles.successLead}>
        Your entry has been successfully registered for <strong>{entered.campaignName}</strong>.
      </p>
      <div className={styles.entryId}>
        <span>Your Lucky Draw Entry ID</span>
        <strong>{entered.entryCode || `#${entered.entryNumber}`}</strong>
        <span>Keep this entry ID for future reference.</span>
      </div>
      <dl className={`${ui.factGrid} ${styles.successFacts}`}>
        <div><dt>Name</dt><dd>{entered.customerName}</dd></div>
        <div><dt>Store</dt><dd>{[entered.storeName, entered.storeCity].filter(Boolean).join(", ")}</dd></div>
        <div><dt>Registered</dt><dd>{formatDateTime(entered.registeredAt)}</dd></div>
        <div><dt>{live ? "Winners revealed live" : "Draw date"}</dt><dd>{formatDateTime(entered.drawDate)}</dd></div>
      </dl>
      <p className={styles.successNote}>
        Winners will be announced after the campaign closes{entered.drawDate ? `, on ${formatDateTime(entered.drawDate)}` : ""}. If you win, we will contact you by SMS at {maskMobile(entered.customerMobile)}
        {contactEmail ? " and by email" : ""} with a claim code to collect your prize at the store.
      </p>
      <p className={styles.notAWin}>Registering does not mean you have won a prize.</p>
      {(entered.confirmationSent || entered.emailSent) && (
        <p className={ui.muted}>
          We sent you a confirmation {entered.confirmationSent && entered.emailSent ? "SMS and email" : entered.confirmationSent ? "SMS" : "email"}.
        </p>
      )}
    </section>
  );
}

function EntryPage() {
  const { campaignId } = useParams();
  const [campaign, setCampaign] = useState(null);
  const [loadError, setLoadError] = useState("");

  // QR check: phase is loading | no_token | needs_code | verified | scan_again | closed
  // undefined until the URL has been read (null = no token in the link).
  const [qrToken, setQrToken] = useState(undefined);
  const [phase, setPhase] = useState("loading");
  const [phaseMessage, setPhaseMessage] = useState("");
  const [access, setAccess] = useState(null);
  const [staffCode, setStaffCode] = useState("");
  const [staffCodeError, setStaffCodeError] = useState("");

  // Details, then the SMS code.
  const [step, setStep] = useState("details");
  const [form, setForm] = useState(blankQrEntryForm);
  const [errors, setErrors] = useState({});
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpSentTo, setOtpSentTo] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState(null);
  const [entered, setEntered] = useState(null);
  const [already, setAlready] = useState(false);

  const [statusMobile, setStatusMobile] = useState("");
  const [statusMobileError, setStatusMobileError] = useState("");
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState("");
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api(`/api/customer/lucky-draw/campaigns/${campaignId}`)
      .then((data) => !cancelled && setCampaign(data))
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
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
  const scannedStore = campaign?.stores?.find((s) => String(s.storeId) === String(access?.store?.storeId || qrInfo?.storeId)) || access?.store || null;

  function scanAgain(message) {
    clearAccess(campaignId);
    setAccess(null);
    setStep("details");
    setPhaseMessage(message || "Please scan the store’s QR code again to enter.");
    setPhase("scan_again");
  }

  /** Branches on the API's error code; returns true when it handled the error. */
  function handleFlowError(err) {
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
      window.requestAnimationFrame(() => document.getElementById(qrFieldId("customerName"))?.focus());
    } catch (err) {
      if (err.code === "STAFF_OTP_REQUIRED" || err.code === "STAFF_OTP_INVALID" || err.status === 429) {
        setPhase("needs_code");
        setStaffCodeError(err.message);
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
  const fieldClass = (key) => `${ui.input} ${errors[key] ? ui.inputError : ""}`;
  const customerFields = campaign?.customerFields || {};

  async function participate(code) {
    const position = campaign.requiresLocation ? await getPosition() : {};
    const result = await api("/api/customer/lucky-draw/participate", {
      method: "POST",
      body: { campaignId, accessToken: access.accessToken, ...qrEntryBody(form, { customerFields }), ...(code ? { otp: code } : {}), ...position },
    });
    clearAccess(campaignId);
    setEntered({ ...result, customerMobile: form.customerMobile });
    setStatusMobile(form.customerMobile);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  }

  async function sendCode() {
    const sent = await api("/api/customer/lucky-draw/otp", {
      method: "POST",
      body: { campaignId, accessToken: access.accessToken, customerMobile: form.customerMobile },
    });
    setOtpSentTo(sent.sentTo);
    setResendAt(Date.now() + sent.resendInSeconds * 1000);
    setNow(Date.now());
  }

  async function submitDetails(event) {
    event.preventDefault();
    setError("");
    setLocationError(null);
    const found = qrEntryFormErrors(form, { customerFields });
    setErrors(found);
    if (Object.keys(found).length) {
      window.requestAnimationFrame(() => focusFirstError(found, qrFieldId));
      return;
    }
    setBusy(true);
    try {
      if (campaign.mobileOtpRequired) {
        await sendCode();
        setOtp("");
        setOtpError("");
        setStep("otp");
        window.requestAnimationFrame(() => document.getElementById("ld-otp")?.focus());
      } else {
        await participate(null);
      }
    } catch (err) {
      if (err.location) setLocationError(err.location);
      else if (!handleFlowError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(event) {
    event.preventDefault();
    setError("");
    setLocationError(null);
    if (!/^\d{6}$/.test(otp)) {
      setOtpError("Enter the 6-digit code we sent by SMS.");
      document.getElementById("ld-otp")?.focus();
      return;
    }
    setBusy(true);
    try {
      await participate(otp);
    } catch (err) {
      if (err.location) setLocationError(err.location);
      else if (err.code === "OTP_INVALID" || err.code === "OTP_EXPIRED") {
        setOtpError(err.message);
        document.getElementById("ld-otp")?.focus();
      } else if (!handleFlowError(err)) setError(err.message);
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

  async function checkStatus(event) {
    event.preventDefault();
    setStatusError("");
    setStatus(null);
    if (!/^[0-9]{10}$/.test(statusMobile)) {
      setStatusMobileError(statusMobile ? "Enter a 10-digit number." : "Enter your mobile number.");
      document.getElementById("ld-status-mobile")?.focus();
      return;
    }
    setStatusMobileError("");
    setChecking(true);
    try {
      setStatus(await api("/api/customer/lucky-draw/status", { method: "POST", body: { campaignId, customerMobile: statusMobile } }));
    } catch (err) {
      setStatusError(err.message);
    } finally {
      setChecking(false);
    }
  }

  if (loadError) {
    return (
      <div className={styles.page}>
        <div className={styles.card}>
          <section className={ui.summaryCard}>
            <h1 className={styles.title}>We couldn&rsquo;t open this Lucky Draw</h1>
            <ErrorBanner message={loadError} />
            <p className={ui.muted}>Scan the store&rsquo;s QR code again, or ask the staff.</p>
          </section>
        </div>
      </div>
    );
  }
  if (!campaign) {
    return (
      <div className={styles.page}>
        <div className={styles.card}><p className={ui.loading}>Loading…</p></div>
      </div>
    );
  }

  const live = campaign.drawType === "live_online";
  const TypeIcon = drawIcon(campaign.drawType);
  const winners = campaign.prizes.reduce((sum, p) => sum + (p.quantity || 1), 0);
  const termsHref = `/lucky-draw/${campaignId}/terms`;
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));

  let main;
  if (entered) {
    main = <Registered entered={entered} campaign={campaign} contactEmail={!!form.customerEmail.trim()} />;
  } else if (already) {
    main = (
      <section className={`${ui.summaryCard} ${ui.resultCard}`} role="status" aria-labelledby="ld-already">
        <span className={ui.resultIcon}><CheckCircle2 size={28} aria-hidden="true" /></span>
        <h2 className={ui.summaryName} id="ld-already">You&rsquo;re already registered</h2>
        <p className={styles.successLead}>You have already registered for this Lucky Draw. Your entry is already confirmed.</p>
        <p className={ui.muted}>Each mobile number can enter once. Use &ldquo;Check my entries&rdquo; below to see your entry.</p>
      </section>
    );
  } else if (!campaign.takesQrEntries) {
    main = <p className={ui.notice}><AlertTriangle size={16} aria-hidden="true" /><span>This draw isn&rsquo;t taking entries by QR code. Ask at the store.</span></p>;
  } else if (phase === "closed" || !campaign.isOpen) {
    main = <p className={ui.notice}><AlertTriangle size={16} aria-hidden="true" /><span>{phaseMessage || closedMessage(campaign)}</span></p>;
  } else if (phase === "loading" || (phase === "verified" && !access)) {
    main = <p className={ui.loading}>Checking the QR code…</p>;
  } else if (phase === "no_token" || phase === "scan_again") {
    main = (
      <section className={ui.summaryCard} aria-labelledby="ld-scan-title">
        <span className={styles.stepIcon}><QrCode size={22} aria-hidden="true" /></span>
        <h2 className={ui.listTitle} id="ld-scan-title">Scan the QR code at the store</h2>
        {phase === "scan_again" ? <ErrorBanner message={phaseMessage} /> : null}
        <p className={ui.muted} style={{ margin: 0 }}>
          To enter, scan the Lucky Draw QR code at one of the participating stores: the printed code at the counter, or the code on the store&rsquo;s screen.
        </p>
      </section>
    );
  } else if (phase === "needs_code") {
    main = (
      <form className={ui.summaryCard} onSubmit={submitStaffCode} noValidate aria-labelledby="ld-code-title">
        <span className={styles.stepIcon}><KeyRound size={22} aria-hidden="true" /></span>
        <h2 className={ui.listTitle} id="ld-code-title">Enter the store code</h2>
        <p className={ui.muted} style={{ margin: 0 }}>
          Ask the staff{scannedStore ? ` at ${scannedStore.storeName}` : ""} for a 6-digit code. It works once, for one minute.
        </p>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="ld-staff-code">Store code<Req /></label>
          <input
            id="ld-staff-code"
            className={`${ui.input} ${styles.codeInput} ${staffCodeError ? ui.inputError : ""}`}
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
            aria-describedby={staffCodeError ? "ld-staff-code-error" : undefined}
          />
          <FieldError id="ld-staff-code-error" message={staffCodeError} />
        </div>
        <button type="submit" className={`${ui.primaryButton} ${styles.block}`} disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
      </form>
    );
  } else if (step === "otp") {
    main = (
      <form className={ui.summaryCard} onSubmit={submitOtp} noValidate aria-labelledby="ld-otp-title">
        <span className={styles.stepIcon}><MessageSquareText size={22} aria-hidden="true" /></span>
        <h2 className={ui.listTitle} id="ld-otp-title">Verify your mobile number</h2>
        <p className={ui.muted} style={{ margin: 0 }}>We sent a 6-digit code by SMS to {otpSentTo || maskMobile(form.customerMobile)}.</p>
        <ErrorBanner message={error} />
        {locationError && (
          <div className={`${ui.submitError} ${styles.locationError}`} role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span><strong>{locationError.title}</strong><span>{locationError.body}</span><span>{locationError.tip}</span></span>
          </div>
        )}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="ld-otp">SMS code<Req /></label>
          <input
            id="ld-otp"
            className={`${ui.input} ${styles.codeInput} ${otpError ? ui.inputError : ""}`}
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
          <FieldError message={otpError} />
        </div>
        <button type="submit" className={`${ui.primaryButton} ${styles.block}`} disabled={busy}>{busy ? "Registering…" : "Confirm my entry"}</button>
        <div className={styles.otpLinks}>
          <button type="button" className={styles.linkButton} onClick={() => setStep("details")} disabled={busy}>
            <ArrowLeft size={14} aria-hidden="true" />Change number
          </button>
          <button type="button" className={styles.linkButton} onClick={resend} disabled={busy || resendIn > 0}>
            {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
          </button>
        </div>
      </form>
    );
  } else {
    main = (
      <form id="enter" className={`${ui.summaryCard} ${styles.anchor}`} onSubmit={submitDetails} noValidate aria-labelledby="ld-enter-title">
        <h2 className={ui.listTitle} id="ld-enter-title">Register for the draw</h2>
        {scannedStore && (
          <p className={styles.verified}><ShieldCheck size={16} aria-hidden="true" /><span>QR checked at <strong>{scannedStore.storeName}</strong></span></p>
        )}
        <ErrorBanner message={error} />
        {locationError && (
          <div className={`${ui.submitError} ${styles.locationError}`} role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span><strong>{locationError.title}</strong><span>{locationError.body}</span><span>{locationError.tip}</span></span>
          </div>
        )}
        <div className={ui.field}>
          <label className={ui.label} htmlFor={qrFieldId("customerName")}>Full name<Req /></label>
          <input id={qrFieldId("customerName")} className={fieldClass("customerName")} value={form.customerName} onChange={(e) => set("customerName", e.target.value)} maxLength={80} autoComplete="name" aria-invalid={!!errors.customerName} />
          <FieldError message={errors.customerName} />
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor={qrFieldId("customerMobile")}>Mobile number<Req /></label>
          <div className={styles.phoneRow}>
            <span className={styles.countryCode} aria-hidden="true">+91</span>
            <input id={qrFieldId("customerMobile")} className={fieldClass("customerMobile")} type="tel" inputMode="numeric" maxLength={10} placeholder="10 digits" value={form.customerMobile} onChange={(e) => set("customerMobile", e.target.value.replace(/\D/g, ""))} autoComplete="tel-national" aria-invalid={!!errors.customerMobile} aria-describedby="ld-mobile-hint" />
          </div>
          <p className={ui.hint} id="ld-mobile-hint" style={{ margin: 0 }}>
            {campaign.mobileOtpRequired ? "We’ll send a code by SMS to confirm it’s yours." : "Indian mobile number."}
          </p>
          <FieldError message={errors.customerMobile} />
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor={qrFieldId("customerEmail")}>Email<Optional /></label>
          <input id={qrFieldId("customerEmail")} className={fieldClass("customerEmail")} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="name@example.com" value={form.customerEmail} onChange={(e) => set("customerEmail", e.target.value)} aria-invalid={!!errors.customerEmail} />
          <FieldError message={errors.customerEmail} />
        </div>
        {customerFields.gender && customerFields.gender !== "off" && (
          <div className={ui.field}>
            <label className={ui.label} htmlFor={qrFieldId("gender")}>Gender{customerFields.gender === "required" ? <Req /> : <Optional />}</label>
            <SelectMenu id={qrFieldId("gender")} value={form.gender} placeholder="Choose" options={GENDER_OPTIONS} invalid={!!errors.gender} onChange={(value) => set("gender", value)} />
            <FieldError message={errors.gender} />
          </div>
        )}
        {customerFields.dateOfBirth && customerFields.dateOfBirth !== "off" && (
          <div className={ui.field}>
            <label className={ui.label} htmlFor={qrFieldId("dateOfBirth")}>Date of birth{customerFields.dateOfBirth === "required" ? <Req /> : <Optional />}</label>
            <input id={qrFieldId("dateOfBirth")} className={fieldClass("dateOfBirth")} type="date" max={new Date().toISOString().slice(0, 10)} value={form.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} autoComplete="bday" aria-invalid={!!errors.dateOfBirth} />
            <FieldError message={errors.dateOfBirth} />
          </div>
        )}
        <div className={ui.publishCheck}>
          <label id={qrFieldId("consent")} tabIndex={-1} className={`${ui.plainCheck} ${errors.consent ? ui.plainCheckError : ""}`}>
            <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} aria-invalid={!!errors.consent} />
            <span>
              I agree to the <Link className={styles.inlineLink} href={termsHref} target="_blank" rel="noopener">participation terms</Link>, and to my details being used to run this draw and contact me about my entry.<Req />
            </span>
          </label>
          <FieldError message={errors.consent} />
          <label className={ui.plainCheck}>
            <input type="checkbox" checked={form.marketingConsent} onChange={(e) => set("marketingConsent", e.target.checked)} />
            <span>Send me offers and updates from this store by SMS and email. (Optional; you can enter without this.)</span>
          </label>
        </div>
        <p className={styles.legal}>
          See how we use your details in the <Link href={`${termsHref}#privacy`} target="_blank" rel="noopener">privacy notice</Link>.
        </p>
        <button type="submit" className={`${ui.primaryButton} ${styles.block}`} disabled={busy}>
          {busy ? (campaign.mobileOtpRequired ? "Sending code…" : "Registering…") : campaign.mobileOtpRequired ? "Send verification code" : "Register"}
        </button>
        {campaign.requiresLocation && <p className={ui.hint} style={{ textAlign: "center", margin: 0 }}>We&rsquo;ll also check your location to confirm you&rsquo;re at the store.</p>}
      </form>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <section className={ui.summaryCard} aria-labelledby="ld-draw-name">
          {campaign.bannerUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.banner} src={campaign.bannerUrl} alt="" />
          )}
          <div className={ui.summaryTitle}>
            <h1 className={styles.title} id="ld-draw-name">{campaign.name}</h1>
            <span className={ui.typeChip}><TypeIcon size={14} aria-hidden="true" />{DRAW_TYPE_LABEL[campaign.drawType]}</span>
          </div>
          {scannedStore && (
            <p className={styles.storeLine}><MapPin size={16} aria-hidden="true" /><span>{scannedStore.storeName}{scannedStore.city ? `, ${scannedStore.city}` : ""}</span></p>
          )}
          {campaign.description && <p className={styles.description}>{campaign.description}</p>}
          <DrawDate drawDate={campaign.drawDate} previousDrawDate={campaign.previousDrawDate} live={live} />
          {!entered && campaign.isOpen && <p className={styles.dateNote}>Entries close {formatDateTime(campaign.endDate)}. {campaign.notice}</p>}
        </section>

        {main}

        <section aria-labelledby="ld-prizes-title">
          <div className={ui.listHead}>
            <h2 className={ui.listTitle} id="ld-prizes-title">Prizes</h2>
            <span className={ui.listCount}>{formatNumber(winners)} winner{winners === 1 ? "" : "s"}</span>
          </div>
          <ul className={ui.rowList}>
            {campaign.prizes.map((prize) => {
              const Icon = levelIcon(prize.rank);
              return (
                <li key={prize.rank} className={ui.row}>
                  {prize.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className={ui.rowIcon} src={prize.imageUrl} alt={prize.prizeDescription} />
                  ) : (
                    <span className={ui.rowIcon}><Icon size={20} aria-hidden="true" /></span>
                  )}
                  <span className={ui.rowMain}>
                    <strong>{prize.prizeDescription}</strong>
                    <span>{prize.level}</span>
                  </span>
                  <span className={ui.rowSide}>
                    <strong>{prize.prizeValue ? formatINR(prize.prizeValue) : "—"}</strong>
                    <span>{prize.quantity > 1 ? `${formatNumber(prize.quantity)} winners` : "1 winner"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className={ui.summaryCard} aria-label="Dates and how to enter">
          <dl className={ui.factGrid} style={{ borderTop: 0, paddingTop: 0 }}>
            <div><dt>Entries open</dt><dd>{formatDayTime(campaign.startDate)}</dd></div>
            <div><dt>Entries close</dt><dd>{formatDayTime(campaign.endDate)}</dd></div>
            <div><dt>{live ? "Winners revealed live" : "Draw date"}</dt><dd>{formatDayTime(campaign.revealDate || campaign.drawDate)}</dd></div>
            <div><dt>Stores</dt><dd>{campaign.stores.map((s) => s.storeName).join(", ") || "—"}</dd></div>
          </dl>
          <p className={styles.howTo}>
            {campaign.entryRule === "one_per_bill" ? `${describeMinBill(campaign.minBillAmount)}.` : "One entry per mobile number."}{" "}
            {!campaign.takesQrEntries ? "Ask the staff to add it when you pay." : "Scan the QR code at a participating store to enter."}
          </p>
          <p className={styles.legal}>
            <Link href={termsHref}>Participation terms</Link> · <Link href={`${termsHref}#privacy`}>Privacy notice</Link>
          </p>
          <Link className={`${ui.secondaryButton} ${styles.block}`} href={`/lucky-draw/${campaignId}/reveal`}>
            {live ? <Radio size={16} aria-hidden="true" /> : <Trophy size={16} aria-hidden="true" />}
            {live ? "Watch the live reveal" : "See the winners"}
          </Link>
        </section>

        <form className={ui.summaryCard} onSubmit={checkStatus} noValidate aria-labelledby="ld-check-title">
          <h2 className={ui.listTitle} id="ld-check-title">Check my entries</h2>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="ld-status-mobile">Mobile number</label>
            <input id="ld-status-mobile" className={`${ui.input} ${statusMobileError ? ui.inputError : ""}`} type="tel" inputMode="numeric" maxLength={10} placeholder="10 digits" value={statusMobile} onChange={(e) => { setStatusMobile(e.target.value.replace(/\D/g, "")); setStatusMobileError(""); }} aria-invalid={!!statusMobileError} />
            <FieldError message={statusMobileError} />
          </div>
          <button type="submit" className={`${ui.secondaryButton} ${styles.block}`} disabled={checking}>{checking ? "Checking…" : "Show my entries"}</button>
          <ErrorBanner message={statusError} />
          {status && (
            <div role="status" className={styles.result}>
              <p className={styles.resultLine}>
                {status.totalEntries === 0 ? "No entry for this number yet." : <><strong>{status.totalEntries}</strong> {status.totalEntries === 1 ? "entry" : "entries"} in this draw.</>}
              </p>
              <DrawDate drawDate={status.drawDate} previousDrawDate={status.previousDrawDate} live={live} />
              {status.wins.map((win, i) => (
                <p key={i} className={styles.win}>
                  <Trophy size={16} aria-hidden="true" />
                  <span>You won the {prizeLevelLabel(win.rank).toLowerCase()}: {win.prizeDescription}. {win.status === "redeemed" ? "Collected." : win.status === "expired" ? "Claim period ended." : `Show your code at the store by ${formatDateTime(win.expiresAt)}.`}</span>
                </p>
              ))}
              {status.revealInProgress && <p className={styles.resultLine}>Winners are being revealed live.</p>}
              {status.campaignStatus === "ended" && !status.revealInProgress && status.totalEntries > 0 && status.wins.length === 0 && (
                <p className={styles.resultLine}>No prize this time.</p>
              )}
            </div>
          )}
        </form>
      </div>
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
