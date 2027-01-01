"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Award, CalendarDays, Check, Crown, Gift, Lock, Medal, Sparkles, Trophy } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import CustomerPageShell from "@/components/customer/CustomerPageShell";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { formatDayTime } from "@/lib/luckyDraw/display";
import styles from "./reveal.module.css";

const POLL_LIVE_MS = 4000;
const POLL_WAITING_MS = 20000;
// Matches the foil wipe in reveal.module.css: each card starts 380 ms after the previous one.
const FOIL_STEP_MS = 380;
const FOIL_MS = 900;

const pad = (n) => String(n).padStart(2, "0");

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** Time left until `target`, ticking every second while `active`. Null until mounted (keeps SSR markup stable). */
function useCountdown(target, active) {
  const [now, setNow] = useState(null);
  useEffect(() => {
    if (!active) return undefined;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active]);
  if (!active || now === null || !target) return null;
  const left = Math.max(0, new Date(target).getTime() - now);
  const s = Math.floor(left / 1000);
  return { done: left === 0, days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

function Countdown({ left }) {
  if (!left) return null;
  if (left.done) {
    return <p className={styles.soon}><span className={styles.soonDot} aria-hidden="true" />The store is about to start the reveal</p>;
  }
  const units = [
    ...(left.days ? [["days", left.days]] : []),
    ["hrs", left.hours],
    ["min", left.minutes],
    ["sec", left.seconds],
  ];
  return (
    <div className={styles.countdown} role="timer" aria-label="Time until the reveal">
      {units.map(([label, value]) => (
        <span key={label} className={styles.tick}>
          <b>{label === "days" ? value : pad(value)}</b>
          <small>{label}</small>
        </span>
      ))}
    </div>
  );
}

function PrizeArt({ category, isGrand, size = "large" }) {
  const Icon = isGrand ? Crown : Gift;
  return category.imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={size === "large" ? styles.heroArt : styles.rungArt} src={category.imageUrl} alt={size === "large" ? category.name : ""} />
  ) : (
    <span className={size === "large" ? styles.heroArt : styles.rungArt} aria-hidden="true"><Icon size={size === "large" ? 44 : 18} /></span>
  );
}

/** "Rahul S." → "RS". */
const initials = (label = "") => {
  const parts = String(label).replace(/\./g, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};
const TIER_ICON = { 1: Crown, 2: Medal, 3: Award };

/** One winner: initials, masked name and number; the tier colours the avatar. */
function WinnerCard({ winner, tier, className = "", style }) {
  return (
    <li className={`${styles.win} ${className}`} style={style}>
      <span className={`${styles.winAvatar} ${styles[`tier${tier}`] || ""}`} aria-hidden="true">{initials(winner.label)}</span>
      <span className={styles.winText}>
        <b>{winner.label}</b>
        {winner.sub && <small>{winner.sub}</small>}
      </span>
    </li>
  );
}

/**
 * Every prize at once, grand prize first: the results board once the draw is over, and the prizes to
 * be won before it starts (each locked until its reveal).
 */
function Board({ categories, status }) {
  const ordered = [...categories].sort((a, b) => a.rank - b.rank);
  return (
    <div className={styles.board}>
      {ordered.map((c) => {
        const tier = Math.min(c.rank, 4);
        const Icon = TIER_ICON[c.rank] || Gift;
        return (
          <section key={c.rank} className={`${styles.boardPrize} ${c.rank === 1 ? styles.boardGrand : ""}`} aria-labelledby={`board-${c.rank}`}>
            <header className={styles.boardHead}>
              {c.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.boardArt} src={c.imageUrl} alt="" />
              ) : (
                <span className={`${styles.boardArt} ${styles[`tier${tier}`] || ""}`} aria-hidden="true"><Icon size={24} /></span>
              )}
              <span className={styles.boardTitle}>
                <span className={`${styles.boardLevel} ${styles[`tier${tier}`] || ""}`}>{c.level}</span>
                <strong id={`board-${c.rank}`}>{c.name}</strong>
              </span>
              <span className={styles.boardValue}>
                <strong>{formatINR(c.value)}</strong>
                <small>{c.quantity > 1 ? `${formatNumber(c.quantity)} winners` : "1 winner"}</small>
              </span>
            </header>
            {status === "not_started" || !c.revealed ? (
              <p className={styles.boardLocked}><Lock size={14} aria-hidden="true" />{status === "not_started" ? "Locked until the draw" : "Not revealed yet"}</p>
            ) : c.winners.length ? (
              <ul className={`${styles.winners} ${c.winners.length === 1 ? styles.winnersSolo : ""}`}>
                {c.winners.map((w, i) => <WinnerCard key={`${w.label}-${i}`} winner={w} tier={tier} />)}
              </ul>
            ) : (
              <p className={styles.boardLocked}>Nobody was eligible for this prize.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function RevealStage() {
  const { campaignId } = useParams();
  const reducedMotion = useReducedMotion();
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [fresh, setFresh] = useState(new Set());
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef(null);
  const confettiFired = useRef(new Set());

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/customer/lucky-draw/campaigns/${campaignId}/reveal`);
      setError("");
      setView(data);
      const revealed = data.categories.filter((c) => c.revealed).map((c) => c.rank);
      // Prizes revealed since the last look get the scratch-off moment and take the spotlight.
      if (seen.current) {
        const newly = revealed.filter((rank) => !seen.current.has(rank));
        if (newly.length) {
          const latest = data.categories.find((c) => c.rank === newly[newly.length - 1]);
          setFresh(new Set(newly));
          setSelected(latest.rank);
          setAnnouncement(`${latest.name} revealed: ${latest.winners.map((w) => w.label).join(", ") || "no winners"}.`);
        }
      } else {
        const upNext = data.categories[data.revealedCount];
        setSelected(revealed.length ? revealed[revealed.length - 1] : upNext?.rank ?? data.categories[0]?.rank ?? null);
      }
      seen.current = new Set(revealed);
    } catch (err) {
      setError(err.message);
    }
  }, [campaignId]);

  useEffect(() => {
    // First load runs as a timer callback, like the polling below.
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!view || view.status === "done") return undefined;
    const timer = setInterval(load, view.status === "live" ? POLL_LIVE_MS : POLL_WAITING_MS);
    return () => clearInterval(timer);
  }, [view, load]);

  const left = useCountdown(view?.revealDate, view?.status === "not_started");

  const grandRank = view?.categories[view.categories.length - 1]?.rank;
  const category = view ? view.categories.find((c) => c.rank === selected) || view.categories[0] : null;
  const freshHere = category && fresh.has(category.rank);

  // Confetti once the foil has come off the last card of a newly revealed prize; bigger for the grand prize.
  // Fires at most once per rank: `view` (and so `category`) is a new object on every poll, which would
  // otherwise re-run this effect and burst confetti again each poll while the prize stays selected.
  useEffect(() => {
    if (!freshHere || reducedMotion || !category.winners.length) return undefined;
    if (confettiFired.current.has(category.rank)) return undefined;
    let cancelled = false;
    const delay = 200 + (category.winners.length - 1) * FOIL_STEP_MS + FOIL_MS;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      confettiFired.current.add(category.rank);
      const { default: confetti } = await import("canvas-confetti");
      if (cancelled) return;
      const colors = ["#ef9e1b", "#f6c35a", "#4f46c8", "#2ed573", "#6f86ff"];
      const grand = category.rank === grandRank;
      confetti({ particleCount: grand ? 160 : 90, spread: grand ? 110 : 80, startVelocity: grand ? 52 : 40, origin: { y: 0.35 }, colors, scalar: 1.05 });
      if (grand) {
        setTimeout(() => {
          confetti({ particleCount: 80, angle: 60, spread: 70, origin: { x: 0, y: 0.6 }, colors });
          confetti({ particleCount: 80, angle: 120, spread: 70, origin: { x: 1, y: 0.6 }, colors });
        }, 350);
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [freshHere, reducedMotion, category, grandRank]);

  const ladder = useMemo(() => view?.categories || [], [view]);
  const ladderRef = useRef(null);

  // Keep the selected prize in view on the swipeable phone row (no-op when the ladder is a column).
  useEffect(() => {
    const row = ladderRef.current;
    const rung = row?.querySelector('[aria-pressed="true"]');
    if (!rung || row.scrollWidth <= row.clientWidth) return;
    const box = row.getBoundingClientRect();
    const chip = rung.getBoundingClientRect();
    const gutter = 16;
    const delta = chip.right > box.right - gutter ? chip.right - box.right + gutter : chip.left < box.left + gutter ? chip.left - box.left - gutter : 0;
    if (delta) row.scrollBy({ left: delta, behavior: reducedMotion ? "auto" : "smooth" });
  }, [selected, reducedMotion, view]);

  if (error && !view) {
    return (
      <div className={styles.page}>
        <div className={styles.shell}><p className={styles.error} role="alert">{error}</p></div>
      </div>
    );
  }
  if (!view) {
    return (
      <div className={styles.page}>
        <div className={styles.shell}><p className={styles.sub}>Loading…</p></div>
      </div>
    );
  }

  const nextUp = view.categories[view.revealedCount];
  const totalWinners = view.categories.reduce((sum, c) => sum + (c.quantity || 1), 0);
  const pool = view.categories.reduce((sum, c) => sum + (c.value || 0) * (c.quantity || 1), 0);
  const isGrand = category?.rank === grandRank;
  const progress = view.totalCategories ? view.revealedCount / view.totalCategories : 0;

  // Store card (as on the Instant Win screens): one store by name; several as "N participating stores".
  const storeCount = view.storeNames.length;
  const storeCardName = storeCount === 1 ? view.storeNames[0] : storeCount > 1 ? `${storeCount} participating stores` : "Lucky Draw";
  const storeCardPlace = storeCount > 1 ? view.storeNames.join(" · ") : null;

  return (
    <CustomerPageShell
      footer={<>Powered by <strong>ScratchX</strong></>}
      wide
      className={styles.page}
      storeName={storeCardName}
      storeLocation={storeCardPlace}
      socialLinks={view.socialLinks}
    >
      <div className={styles.shell}>
        {view.status !== "not_started" && (
          <header className={styles.top}>
            {view.status === "live" && <span className={styles.badge}><span className={styles.liveDot} aria-hidden="true" />Live</span>}
            {view.status === "done" && <span className={`${styles.badge} ${styles.badgeDone}`}><Sparkles size={13} aria-hidden="true" />Results</span>}
          </header>
        )}

        <div className={styles.head}>
          <h1 className={styles.title}>{view.name}</h1>
          <div className={styles.chips}>
            {view.revealDate && <span className={styles.chip}><CalendarDays size={14} aria-hidden="true" />{view.status === "done" ? "Drawn" : "Reveal"} {formatDayTime(view.revealDate)}</span>}
            <span className={styles.chip}><Trophy size={14} aria-hidden="true" />{formatNumber(totalWinners)} winner{totalWinners === 1 ? "" : "s"}</span>
            {pool > 0 && <span className={styles.chip}><Gift size={14} aria-hidden="true" />{formatINR(pool)} in prizes</span>}
          </div>
          {view.status === "not_started" && (
            <>
              <p className={styles.sub}>The winners will be revealed in</p>
              <Countdown left={left} />
            </>
          )}
          {view.status !== "not_started" && (
            <div className={styles.progressRow}>
              <p className={styles.sub}>
                {view.status === "live"
                  ? `${view.revealedCount} of ${view.totalCategories} prizes revealed${nextUp ? ` · Next: ${nextUp.name}` : ""}`
                  : "All prizes revealed. Congratulations to the winners!"}
              </p>
              <span className={styles.meter} aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></span>
            </div>
          )}
        </div>

        {view.status !== "live" ? (
          <>
            {view.status === "not_started" && <h2 className={styles.boardTitleMain}>Prizes to be won</h2>}
            {view.status === "done" && <h2 className={styles.boardTitleMain}>Winners</h2>}
            <Board categories={view.categories} status={view.status} />
          </>
        ) : (
        <div className={styles.stage}>
          <nav ref={ladderRef} className={styles.ladder} aria-label="Prizes, smallest prize first">
            {ladder.map((c) => {
              const isNext = view.status === "live" && nextUp?.rank === c.rank;
              const grand = c.rank === grandRank;
              return (
                <button
                  key={c.rank}
                  type="button"
                  aria-pressed={c.rank === category?.rank}
                  className={`${styles.rung} ${c.rank === category?.rank ? styles.rungOn : ""} ${c.revealed ? styles.rungDone : ""} ${isNext ? styles.rungNext : ""} ${grand ? styles.rungGrand : ""}`}
                  onClick={() => setSelected(c.rank)}
                >
                  <PrizeArt category={c} isGrand={grand} size="small" />
                  <span className={styles.rungText}>
                    <b>{c.level}</b>
                    <span>{c.name} · {formatINR(c.value)}</span>
                  </span>
                  <span className={styles.rungState} aria-hidden="true">
                    {c.revealed ? <Check size={15} /> : isNext ? <span className={styles.nextDot} /> : <Lock size={13} />}
                  </span>
                  <span className={styles.srOnly}>{c.revealed ? "revealed" : isNext ? "up next" : "not revealed yet"}</span>
                </button>
              );
            })}
          </nav>

          {category && (
            <section key={category.rank} className={`${styles.spotlight} ${isGrand ? styles.spotlightGrand : ""} ${freshHere ? styles.spotlightFresh : ""}`} aria-labelledby="prize-name">
              <div className={styles.hero}>
                <PrizeArt category={category} isGrand={isGrand} />
                <div className={styles.heroText}>
                  <h2 id="prize-name" className={styles.prizeName}>
                    {category.name}
                    {isGrand && <span className={styles.grandTag}><Crown size={14} aria-hidden="true" />Grand Prize</span>}
                  </h2>
                  <p className={styles.prizeValue}>{formatINR(category.value)}<small>{category.quantity > 1 ? `each · ${category.quantity} winners` : "1 winner"}</small></p>
                </div>
              </div>

              {category.revealed ? (
                category.winners.length ? (
                  <ul className={`${styles.winners} ${category.winners.length === 1 ? styles.winnersSolo : ""}`}>
                    {category.winners.map((w, i) => (
                      <WinnerCard key={`${w.label}-${i}`} winner={w} tier={Math.min(category.rank, 4)} className={freshHere && !reducedMotion ? styles.foil : ""} style={{ "--i": i }} />
                    ))}
                  </ul>
                ) : (
                  <p className={styles.sub}>Nobody was eligible for this prize.</p>
                )
              ) : (
                <div className={`${styles.locked} ${view.status === "live" && nextUp?.rank === category.rank ? styles.lockedNext : ""}`}>
                  <span className={styles.lockRing}><Lock size={26} aria-hidden="true" /></span>
                  <b>{view.status === "not_started" ? "Not revealed yet" : nextUp?.rank === category.rank ? "Up next" : "Revealed later"}</b>
                </div>
              )}
            </section>
          )}
        </div>
        )}

        <p className={styles.srOnly} aria-live="polite">{announcement}</p>
        <p className={styles.foot}>
          {view.drawType === "physical" ? "Drawn in the store." : "Picked at random from every entry."} One win per customer. Winners are contacted with a claim code to collect their prize at the store.
        </p>
      </div>
    </CustomerPageShell>
  );
}

export default function RevealPage() {
  return (
    <FlagGate>
      <RevealStage />
    </FlagGate>
  );
}
