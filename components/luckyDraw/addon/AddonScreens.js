"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useEffect, useRef } from "react";
import {
  AlertCircle, ArrowRight, CalendarDays, Check, ChevronRight, CircleHelp, Info, Lock, QrCode, ShieldCheck, Smartphone, Sparkle, Store, Ticket, Trophy,
} from "lucide-react";
import PageHead from "@/components/luckyDraw/PageHead";
import { DEMO_OTP_CODE, IS_DEMO } from "@/lib/demoMode";
import { clock, dayLabel, daysText, priceLine } from "@/lib/luckyDraw/addonText";
import s from "./addon.module.css";

/**
 * The screens for activating the Lucky Draw add-on (screens 02-05 of the owner's design). They only
 * draw what they are given; ActivateAddon.js holds the steps and talks to the server.
 */
export const ADDON_PATH = "/lucky-draws/addon";
export const TERMS_PATH = `${ADDON_PATH}/terms`;
export const USAGE_PATH = "/lucky-draws/usage";
const DASHBOARD = "/merchant-overview";

export function Screen({ title, back, children, foot, note }) {
  return (
    <div className={s.page}>
      <PageHead title={title} back={back} />
      <div className={s.body}>{children}</div>
      {foot && (
        <div className={s.foot}>
          {foot}
          {note && <p className={s.footNote}>{note}</p>}
        </div>
      )}
    </div>
  );
}

/** Focused when its screen opens, so screen readers hear where they are. */
function StepHeading({ children, className = s.heading }) {
  const ref = useRef(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return <h2 ref={ref} tabIndex={-1} className={className}>{children}</h2>;
}

const Go = ({ children, busy, busyText, ...props }) => (
  <button type="button" className={s.primary} {...props} disabled={props.disabled || busy}>
    <span>{busy ? busyText : children}</span>
    <ArrowRight size={19} aria-hidden="true" />
  </button>
);
export const GoLink = ({ children, href }) => (
  <Link className={s.primary} href={href}><span>{children}</span><ArrowRight size={19} aria-hidden="true" /></Link>
);

function Steps({ at }) {
  return (
    <div className={s.steps}>
      <span className={s.bar} />
      <span className={`${s.bar} ${at < 2 ? s.barNext : ""}`} />
      <span className={s.stepText}>Step {at} of 2</span>
    </div>
  );
}

/** What went wrong and, when useful, who can help. */
export function Problem({ message, support = false }) {
  if (!message) return null;
  return (
    <div className={s.problem} role="alert">
      <AlertCircle size={19} aria-hidden="true" />
      <p>{message}{support && !IS_DEMO && <> <Link href="/support">Contact support</Link></>}</p>
    </div>
  );
}

export function OfferScreen({ offer, pricing, onActivate }) {
  return (
    <Screen
      title="Lucky Draw"
      back={{ href: DASHBOARD, label: "Back to the dashboard" }}
      foot={<Go onClick={onActivate}>Activate for Free</Go>}
      note="No activation charge"
    >
      <div className={s.picture}>
        <span className={s.launch}>Launch offer</span>
        <strong>Lucky Draw</strong>
        <Image src="/lucky-draw/addon-gifts.webp" alt="" width={284} height={288} priority />
      </div>
      <div>
        <StepHeading>Start your Lucky Draw</StepHeading>
        <p className={s.lead}>Give customers another reason to shop with you.</p>
      </div>
      <dl className={s.facts}>
        <div><dd>{offer.freeEntries}</dd><dt>Free entries</dt></div>
        <div><dd>{daysText(offer.freeDays)}</dd><dt>From activation</dt></div>
      </dl>
      <p className={s.deadline}><CalendarDays size={20} aria-hidden="true" />Activate for free by {dayLabel(offer.lastDay)}</p>
      <ul className={s.points}>
        <li><span className={s.icon}><QrCode size={22} aria-hidden="true" /></span><div><strong>Easy QR entry</strong><span>Register customers in seconds.</span></div></li>
        <li><span className={s.icon}><Trophy size={22} aria-hidden="true" /></span><div><strong>Manage prizes &amp; draws</strong><span>Set up rewards and choose winners.</span></div></li>
      </ul>
      <p className={s.info}><Info size={19} aria-hidden="true" />{priceLine(pricing)}</p>
      <Link className={s.link} href={TERMS_PATH}>View offer terms<ChevronRight size={17} aria-hidden="true" /></Link>
    </Screen>
  );
}

export function NumberScreen({ phone, businessName, busy, error, onSend }) {
  const number = String(phone || "").replace(/^\+91\s*/, "");
  return (
    <Screen
      title="Activate Lucky Draw"
      back={{ href: ADDON_PATH, label: "Back to the offer" }}
      foot={phone
        ? <Go onClick={onSend} busy={busy} busyText="Sending…">{error ? "Try Again" : "Get Verification Code"}</Go>
        : <GoLink href="/settings">Open Settings</GoLink>}
      note="Your account stays secure."
    >
      <Steps at={1} />
      <span className={s.badge}><Smartphone size={34} aria-hidden="true" /><i><ShieldCheck size={17} aria-hidden="true" /></i></span>
      <div>
        <StepHeading>Verify your registered number</StepHeading>
        <p className={s.lead}>We&rsquo;ll send a verification code on WhatsApp to the mobile number linked to your ScratchX account.</p>
      </div>
      {phone ? (
        <div className={s.field}>
          <span className={s.label} id="ld-addon-number">Registered mobile number</span>
          <div className={s.number} role="group" aria-labelledby="ld-addon-number">
            <span>+91</span>
            <strong aria-label={`ending in ${number.slice(-3)}`}>{number}</strong>
            <Lock size={19} aria-hidden="true" />
          </div>
        </div>
      ) : (
        <Problem message="Add your mobile number in Settings first." />
      )}
      {businessName && (
        <div className={s.business}>
          <span className={s.icon}><Store size={22} aria-hidden="true" /></span>
          <div><span>Business account</span><strong>{businessName}</strong></div>
        </div>
      )}
      <Problem message={error} support />
      {phone && (
        <div className={s.help}>
          <CircleHelp size={20} aria-hidden="true" />
          <div>
            <strong>Can&rsquo;t access this number?</strong>
            <p>Contact support to update your registered mobile number.</p>
            {/* The demo has no Support page. */}
            {!IS_DEMO && <Link className={s.link} href="/support">Contact Support<ChevronRight size={17} aria-hidden="true" /></Link>}
          </div>
        </div>
      )}
    </Screen>
  );
}

export function CodeScreen({ phone, freeEntries, code, onCode, agreed, onAgreed, secondsLeft, onResend, onSubmit, busy, error, support, inputRef }) {
  const ready = code.length === 6 && agreed;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) onSubmit();
      }}
      noValidate
    >
      <Screen
        title="Activate Lucky Draw"
        back={{ href: `${ADDON_PATH}?step=number`, label: "Back to your number" }}
        foot={<Go type="submit" onClick={undefined} disabled={!ready} busy={busy === "activate"} busyText="Activating…">Verify &amp; Activate</Go>}
        note={`${freeEntries} free entries will be added after verification.`}
      >
        <Steps at={2} />
        <span className={s.badge}><Lock size={34} aria-hidden="true" /><i><Check size={17} aria-hidden="true" /></i></span>
        <div>
          <StepHeading>Enter verification code</StepHeading>
          {IS_DEMO
            ? <p className={s.lead}>This is a demo, so no code is sent. Use the demo code <strong>{DEMO_OTP_CODE}</strong>.</p>
            : <p className={s.lead}>Enter the 6-digit code sent on WhatsApp to your registered mobile number.</p>}
          <p className={s.sentTo}>{phone}</p>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="ld-addon-code">Verification code</label>
          {/* One real input over six drawn boxes, so paste and the phone's own code suggestion work. */}
          <div className={`${s.code} ${error ? s.codeWrong : ""}`}>
            <input
              id="ld-addon-code"
              ref={inputRef}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => onCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              aria-invalid={!!error}
              aria-describedby={error ? "ld-addon-code-error" : undefined}
            />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} className={i === Math.min(code.length, 5) ? s.boxNow : ""} aria-hidden="true">{code[i] || ""}</span>
            ))}
          </div>
          <div id="ld-addon-code-error"><Problem message={error} support={support} /></div>
          <p className={s.resend}>
            <span>Didn&rsquo;t receive the code?</span>
            <button type="button" onClick={onResend} disabled={!!busy || secondsLeft > 0}>
              {busy === "send" ? "Sending…" : secondsLeft > 0 ? `Resend in ${clock(secondsLeft)}` : "Resend Code"}
            </button>
          </p>
        </div>
        <div className={s.agree}>
          <input id="ld-addon-agree" type="checkbox" checked={agreed} onChange={(e) => onAgreed(e.target.checked)} />
          {/* A new tab, so the code typed here is not lost. */}
          <label htmlFor="ld-addon-agree">I agree to the <a href={TERMS_PATH} target="_blank" rel="noopener">Lucky Draw add-on terms.</a></label>
        </div>
        <p className={s.quiet}><ShieldCheck size={19} aria-hidden="true" />Only the registered business number can activate this add-on.</p>
      </Screen>
    </form>
  );
}

/** Right after activating. From then on this business has the Plan & Usage page. */
export function ActivatedScreen({ status }) {
  const { free, offer, pricing } = status;
  const days = daysText(offer.freeDays);
  return (
    <Screen
      title="Lucky Draw"
      back={{ href: DASHBOARD, label: "Back to the dashboard" }}
      foot={<>
        <GoLink href="/lucky-draws/new">Create Your First Lucky Draw</GoLink>
        <Link className={s.secondary} href={DASHBOARD}>Go to Dashboard</Link>
      </>}
    >
      <div className={s.success}>
        <span className={s.tick}>
          <Check size={46} strokeWidth={2.4} aria-hidden="true" />
          <Sparkle className={s.spark1} size={20} aria-hidden="true" /><Sparkle className={s.spark2} size={14} aria-hidden="true" /><Sparkle className={s.spark3} size={16} aria-hidden="true" />
        </span>
        <StepHeading>Lucky Draw Activated!</StepHeading>
        <p className={s.lead}>You&rsquo;re ready to create your first Lucky Draw campaign.</p>
      </div>
      {free && (
        <div className={s.grant}>
          <span className={s.ticket}><Ticket size={24} aria-hidden="true" /></span>
          <span className={s.active}>Active</span>
          <strong className={s.big}>{free.granted}</strong>
          <span className={s.bigLabel}>Free entries added</span>
          <div className={s.until}>
            <CalendarDays size={22} aria-hidden="true" />
            <div><span>Valid until</span><strong>{dayLabel(free.lastDay)}</strong></div>
            <em>{days}</em>
          </div>
        </div>
      )}
      <p className={s.quiet}><Info size={19} aria-hidden="true" />Use your free entries within {days}. {priceLine(pricing)}</p>
      <Link className={s.link} href={USAGE_PATH}>View Plan &amp; Usage<ChevronRight size={17} aria-hidden="true" /></Link>
    </Screen>
  );
}

const NOTICES = {
  unlimited: { title: "Lucky Draw is already yours", text: "Your plan includes Lucky Draw without an entry limit. There is nothing to activate.", action: ["/lucky-draws", "Go to Lucky Draws"] },
  not_open: { title: "This offer has not started yet", text: "Please come back soon.", action: [DASHBOARD, "Go to Dashboard"] },
  offer_closed: { title: "This free offer has ended", text: "Contact support if you would like to use Lucky Draw.", action: [DASHBOARD, "Go to Dashboard"], support: true },
  no_plan: { title: "Choose a plan first", text: "You need an active ScratchX plan to activate Lucky Draw.", action: ["/subscription", "See Plans"] },
  unavailable: { title: "Lucky Draw can’t be activated right now", text: "Please try again later.", action: [DASHBOARD, "Go to Dashboard"], support: true },
  not_owner: { title: "Only the account owner can do this", text: "Please ask the owner to activate Lucky Draw.", action: [DASHBOARD, "Go to Dashboard"] },
};

/** Whenever there is nothing to activate here: says why, and where to go. */
export function NoticeScreen({ state, untilDay = null }) {
  const notice = NOTICES[state] || NOTICES.unavailable;
  return (
    <Screen
      title="Lucky Draw"
      back={{ href: DASHBOARD, label: "Back to the dashboard" }}
      foot={<>
        <GoLink href={notice.action[0]}>{notice.action[1]}</GoLink>
        {notice.support && !IS_DEMO && <Link className={s.secondary} href="/support">Contact support</Link>}
      </>}
    >
      <div className={s.notice}>
        <Image src="/lucky-draw/addon-gifts.webp" alt="" width={284} height={288} />
        <StepHeading>{notice.title}</StepHeading>
        <p className={s.lead}>{untilDay ? `Your plan includes Lucky Draw without an entry limit until ${dayLabel(untilDay)}.` : notice.text}</p>
      </div>
    </Screen>
  );
}

export function LoadingScreen() {
  return (
    <Screen title="Lucky Draw" back={{ href: DASHBOARD, label: "Back to the dashboard" }}>
      <p className={s.srOnly} role="status">Loading…</p>
      <div className={`${s.bone} ${s.bonePicture}`} /><div className={s.bone} /><div className={`${s.bone} ${s.boneFacts}`} /><div className={s.bone} />
    </Screen>
  );
}

export function FailedScreen({ message, onRetry, busy }) {
  return (
    <Screen
      title="Lucky Draw"
      back={{ href: DASHBOARD, label: "Back to the dashboard" }}
      foot={<Go onClick={onRetry} busy={busy} busyText="Trying…">Try Again</Go>}
    >
      <Problem message={message} />
    </Screen>
  );
}
