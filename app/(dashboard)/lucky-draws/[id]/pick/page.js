"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, Clock, FileDown, Hash, Lock, Search, Send, Store, Trophy, Undo2, Users } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import { levelIcon } from "@/components/luckyDraw/icons";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { formatDayTime } from "@/lib/luckyDraw/display";
import styles from "../../luckyDraws.module.css";
import p from "./pick.module.css";

// Physical draws: the owner draws slips from a bowl in the shop and records each winner here,
// smallest prize first and the grand prize last. Each pick can be undone for a minute; the winner
// is messaged after that.

const POLL_FAST_MS = 5000; // while a pick can still be undone (keeps the send status fresh)
const POLL_SLOW_MS = 20000;

const tier = (rank) => p[`tier${Math.min(rank, 4)}`];
const initials = (name = "") => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};
// Capped at the undo window: the server's clock can be a second ahead of this device's.
const UNDO_SECONDS = 60;
const secondsLeft = (until, now) => (until ? Math.min(UNDO_SECONDS, Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000))) : 0);

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function SlipsButton({ campaignId, compact = false }) {
  return (
    <a href={`/api/lucky-draws/campaigns/${campaignId}/slips`} className={compact ? p.slipsLink : styles.secondaryButton} download>
      <FileDown size={16} aria-hidden="true" />Download entry slips (PDF)
    </a>
  );
}

function sendStatus(w, now, paused) {
  const left = secondsLeft(w.undoUntil, now);
  if (left > 0) return { cls: p.chipWait, text: !paused ? `Message in ${left}s` : w.hasEmail ? `Email in ${left}s` : `Undo for ${left}s` };
  if (w.status === "notified") return { cls: p.chipSent, text: paused ? "Emailed" : "Messaged" };
  if (w.status === "claimed") return { cls: p.chipSent, text: "Claimed" };
  if (w.status === "redeemed") return { cls: p.chipSent, text: "Prize collected" };
  if (w.status === "expired") return { cls: p.chipOff, text: "Expired" };
  if (paused && !w.hasEmail) return { cls: p.chipOff, text: "No email given" };
  return { cls: p.chipWait, text: "Sending…" };
}

function PickWinners() {
  const { id } = useParams();
  const [drawId, setDrawId] = useState(null);
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [code, setCode] = useState("");
  const [lookup, setLookup] = useState(null);
  const [lookupError, setLookupError] = useState("");
  const [looking, setLooking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [rowBusy, setRowBusy] = useState(null);
  const [rowError, setRowError] = useState("");
  const [finishOpen, setFinishOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState("");
  const [justPicked, setJustPicked] = useState(null);
  const inputRef = useRef(null);

  const undoOpen = !!state?.winners?.some((w) => w.undoUntil && new Date(w.undoUntil).getTime() > Date.now());
  const now = useNow(undoOpen);

  const refresh = useCallback(async (forDraw) => {
    const target = forDraw || drawId;
    if (!target) return;
    try {
      setState(await api(`/api/lucky-draws/draws/${target}/picks`));
    } catch (err) {
      setLoadError(err.message);
    }
  }, [drawId]);

  useEffect(() => {
    api(`/api/lucky-draws/campaigns/${id}`)
      .then((detail) => {
        const target = detail.openDraw?._id || detail.pastDraws?.[0]?._id;
        if (!target) throw new Error("This draw has no open draw to pick winners for.");
        if (detail.campaign.drawType !== "physical") {
          setState({ notPhysical: true });
          return;
        }
        setDrawId(target);
        return refresh(target);
      })
      .catch((err) => setLoadError(err.message));
  }, [id, refresh]);

  useEffect(() => {
    if (!drawId || !state || state.completed || state.notPhysical) return undefined;
    const timer = setInterval(() => refresh(), undoOpen ? POLL_FAST_MS : POLL_SLOW_MS);
    return () => clearInterval(timer);
  }, [drawId, state, undoOpen, refresh]);

  const shell = (content) => (
    <div className={p.page}>
      <div className={p.shell}>
        <Link href={`/lucky-draws/${id}`} className={p.back}><ChevronLeft size={16} aria-hidden="true" />Back to the draw</Link>
        {content}
      </div>
    </div>
  );

  const stop = (icon, title, message, extra = null) =>
    shell(
      <>
        <div className={p.head}><h1>Pick winners</h1></div>
        <section className={p.stop}>
          <span className={p.stopIcon}>{icon}</span>
          <strong>{title}</strong>
          <span>{message}</span>
          {extra}
          <Link href={`/lucky-draws/${id}`} className={p.secondary}>Back to the draw</Link>
        </section>
      </>,
    );

  if (!state) {
    return shell(
      loadError ? (
        <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{loadError}</p>
      ) : (
        <div className={p.skeleton} aria-busy="true" aria-label="Loading"><span /><span /><span /></div>
      ),
    );
  }
  if (state.notPhysical) return stop(<Lock size={24} aria-hidden="true" />, "Winners are picked automatically", "Only physical draws have their winners picked by hand.");
  if (state.entriesOpen) {
    return stop(
      <Clock size={24} aria-hidden="true" />,
      "Entries are still open",
      `You can pick the winners once entries close on ${formatDayTime(state.campaign.endDate)}. You can print the slips now, but customers who enter later won't be on them.`,
      <SlipsButton campaignId={id} />,
    );
  }
  if (!state.completed && state.customerCount === 0) return stop(<Users size={24} aria-hidden="true" />, "Nobody entered", "There's no one to pick for this draw.");

  const { next, winners, prizes } = state;
  const progress = state.totalSlots ? Math.round((state.filled * 100) / state.totalSlots) : 0;
  const allFilled = !state.completed && !next;

  async function find(event) {
    event?.preventDefault();
    const typed = code.trim();
    setLookup(null);
    setLookupError("");
    setJustPicked(null);
    if (!typed) {
      setLookupError("Enter the entry ID from the slip.");
      return;
    }
    setLooking(true);
    try {
      setLookup(await api(`/api/lucky-draws/draws/${drawId}/picks/lookup?code=${encodeURIComponent(typed)}`));
    } catch (err) {
      setLookupError(err.message);
    } finally {
      setLooking(false);
    }
  }

  async function markWinner() {
    setSaving(true);
    setSaveError("");
    try {
      const result = await api(`/api/lucky-draws/draws/${drawId}/picks`, { method: "POST", body: { entryCode: lookup.entry.entryCode } });
      setState(result.state);
      setJustPicked(result.winner);
      setConfirm(false);
      setLookup(null);
      setCode("");
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function rowAction(winner, kind) {
    setRowBusy(`${kind}-${winner._id}`);
    setRowError("");
    try {
      const result = kind === "undo"
        ? await api(`/api/lucky-draws/draws/${drawId}/picks/${winner._id}`, { method: "DELETE" })
        : await api(`/api/lucky-draws/draws/${drawId}/picks/${winner._id}/send`, { method: "POST" });
      setState(result.state);
      if (kind === "undo") {
        // Whatever was looked up may have changed (the undone customer can win again).
        setJustPicked(null);
        setLookup(null);
        setLookupError("");
      }
    } catch (err) {
      setRowError(err.message);
      refresh();
    } finally {
      setRowBusy(null);
    }
  }

  async function finish() {
    setFinishing(true);
    setFinishError("");
    try {
      setState(await api(`/api/lucky-draws/draws/${drawId}/finish`, { method: "POST" }));
      setFinishOpen(false);
    } catch (err) {
      setFinishError(err.message);
    } finally {
      setFinishing(false);
    }
  }

  const NextIcon = next ? levelIcon(next.rank) : Trophy;

  return shell(
    <>
      <div className={p.head}>
        <div className={p.headRow}>
          <div>
            <h1>{state.completed ? "Winners picked" : "Pick winners"}</h1>
            <p>{state.campaign.name}</p>
          </div>
          <SlipsButton campaignId={id} compact />
        </div>
        <div className={p.progressCard}>
          <div className={p.progressTop}>
            <span><strong>{formatNumber(state.filled)}</strong> of {formatNumber(state.totalSlots)} winners picked</span>
            <span className={p.facts}>
              <span><Users size={14} aria-hidden="true" />{formatNumber(state.entryCount)} slips</span>
              <span><Trophy size={14} aria-hidden="true" />One win per customer</span>
            </span>
          </div>
          <div className={p.progressBar} aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
        </div>
      </div>

      {state.messagesPaused && (
        <p className={p.warn}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>SMS is paused, so winners get their prize link by email. A winner who gave no email can&rsquo;t get the link, or claim, until WhatsApp messages are set up.</span>
        </p>
      )}

      {state.totalSlots < state.prizeSlots && !state.completed && (
        <p className={p.warn}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Only {formatNumber(state.customerCount)} customer{state.customerCount === 1 ? "" : "s"} entered, so {formatNumber(state.totalSlots)} prize{state.totalSlots === 1 ? " is" : "s are"} given, ending with the Grand Prize. The smallest prizes are left out.</span>
        </p>
      )}

      {state.completed && (
        <section className={p.doneCard}>
          <CheckCircle2 size={28} aria-hidden="true" />
          <div>
            <strong>The draw is finished</strong>
            <span>All {formatNumber(state.filled)} winners are saved and are being messaged. Track them on the Winners tab.</span>
          </div>
          <Link href={`/lucky-draws/${id}`} className={styles.primaryButton}>See winners</Link>
        </section>
      )}

      {next && (
        <section className={p.nowCard} aria-labelledby="ld-now">
          <div className={p.nowHead}>
            <span className={`${p.prizeIcon} ${tier(next.rank)}`}><NextIcon size={22} aria-hidden="true" /></span>
            <span className={p.prizeTitle}>
              <span className={p.nowLabel} id="ld-now">Now drawing</span>
              <strong>{next.label} · {next.prizeDescription}</strong>
            </span>
            <span className={p.prizeValue}>
              {next.prizeValue > 0 && <strong>{formatINR(next.prizeValue)}</strong>}
              <span className={p.leftPill}>{formatNumber(next.left)} of {formatNumber(next.total)} left</span>
            </span>
          </div>

          <form className={p.codeForm} onSubmit={find} noValidate>
            <label htmlFor="ld-slip-code" className={p.codeLabel}>Entry ID from the slip</label>
            <div className={p.codeRow}>
              <span className={p.codeField}>
                <Hash size={18} aria-hidden="true" />
                <input
                  id="ld-slip-code"
                  ref={inputRef}
                  value={code}
                  onChange={(e) => { setCode(e.target.value); setLookup(null); setLookupError(""); }}
                  placeholder="SX-2K26-482125, or just 482125"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  aria-invalid={!!lookupError}
                  aria-describedby={lookupError ? "ld-slip-error" : undefined}
                />
              </span>
              <button type="submit" className={styles.primaryButton} disabled={looking}><Search size={16} aria-hidden="true" />{looking ? "Finding…" : "Find"}</button>
            </div>
            {lookupError && <p id="ld-slip-error" className={styles.fieldError} role="alert"><AlertCircle size={13} aria-hidden="true" />{lookupError}</p>}
          </form>

          {justPicked && (
            <p className={p.pickedNote} role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span><strong>{justPicked.customerName}</strong> won the {justPicked.label}. Draw the next slip.</span>
            </p>
          )}

          {lookup && (
            <div className={`${p.entryCard} ${lookup.blocked ? p.entryBlocked : ""}`}>
              <div className={p.entryTop}>
                <span className={p.avatar} aria-hidden="true">{initials(lookup.entry.customerName)}</span>
                <span className={p.who}>
                  <strong>{lookup.entry.customerName}</strong>
                  <span className={p.slotFacts}>
                    <span><Hash size={12} aria-hidden="true" />{lookup.entry.entryCode}</span>
                    <span>{lookup.entry.maskedPhone}</span>
                    {lookup.entry.storeName && <span><Store size={12} aria-hidden="true" />{lookup.entry.storeName}</span>}
                  </span>
                  <span className={p.slotFacts}>
                    <span>Entered {formatDayTime(lookup.entry.enteredAt)}</span>
                    {lookup.entry.billAmount != null && <span>Bill {formatINR(lookup.entry.billAmount)}</span>}
                  </span>
                </span>
              </div>
              {lookup.blocked ? (
                <p className={p.blockedNote} role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{lookup.blocked.message}</span></p>
              ) : (
                <button type="button" className={`${styles.primaryButton} ${p.markBtn}`} onClick={() => { setSaveError(""); setConfirm(true); }}>
                  <Trophy size={16} aria-hidden="true" />Mark as winner
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {!state.completed && (allFilled || state.canFinish) && (
        <section className={p.doneCard}>
          <Trophy size={28} aria-hidden="true" />
          <div>
            <strong>{allFilled ? "Every prize has a winner" : "Everyone who entered has won"}</strong>
            <span>
              {undoOpen
                ? "You can still undo the last picks. The draw finishes by itself once the undo time is over, or finish it now."
                : allFilled
                  ? "Finish the draw to send every message."
                  : "The prizes left have no one to go to. Finish the draw to close it; they aren't given out."}
            </span>
          </div>
          <button type="button" className={styles.primaryButton} onClick={() => { setFinishError(""); setFinishOpen(true); }}>Finish draw</button>
        </section>
      )}

      <section className={p.board} aria-labelledby="ld-board">
        <h2 id="ld-board" className={p.sectionTitle}>Prizes, smallest first</h2>
        <ul className={p.boardList}>
          {prizes.map((prize) => {
            const Icon = levelIcon(prize.rank);
            const complete = prize.toAward > 0 && prize.won >= prize.toAward;
            const current = next?.rank === prize.rank;
            return (
              <li key={prize.rank} className={`${p.boardRow} ${current ? p.boardCurrent : ""} ${prize.toAward === 0 ? p.boardOff : ""}`}>
                <span className={`${p.boardIcon} ${tier(prize.rank)}`}><Icon size={18} aria-hidden="true" /></span>
                <span className={p.who}>
                  <strong>{prize.label} · {prize.prizeDescription}</strong>
                  <span>{prize.toAward === 0 ? "Not given (too few customers)" : `${formatNumber(prize.quantity)} winner${prize.quantity === 1 ? "" : "s"}${prize.prizeValue ? ` · ${formatINR(prize.prizeValue)} each` : ""}`}</span>
                </span>
                {prize.toAward > 0 && (
                  <span className={complete ? p.boardDone : p.boardCount}>
                    {complete ? <><CheckCircle2 size={14} aria-hidden="true" />Done</> : `${formatNumber(prize.won)} / ${formatNumber(prize.toAward)}`}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={p.board} aria-labelledby="ld-winners">
        <h2 id="ld-winners" className={p.sectionTitle}>Winners so far {winners.length > 0 && <span className={p.countTag}>{formatNumber(winners.length)}</span>}</h2>
        {rowError && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{rowError}</p>}
        {winners.length === 0 ? (
          <p className={p.searchNote}>No winners yet. Draw the first slip for the {next?.label || "first prize"}.</p>
        ) : (
          <ul className={p.boardList}>
            {winners.map((w) => {
              const left = secondsLeft(w.undoUntil, now);
              const chip = sendStatus(w, now, state.messagesPaused);
              return (
                <li key={w._id} className={`${p.winnerRow} ${left > 0 ? p.winnerFresh : ""}`}>
                  <span className={`${p.avatar} ${p.avatarPicked}`} aria-hidden="true">{initials(w.customerName)}</span>
                  <span className={p.who}>
                    <strong>{w.customerName}</strong>
                    <span className={p.slotFacts}>
                      <span className={`${p.levelTag} ${tier(w.rank)}`}>{w.label}</span>
                      <span><Hash size={12} aria-hidden="true" />{w.entryCode}</span>
                      <span>{w.maskedPhone}</span>
                    </span>
                  </span>
                  <span className={p.winnerSide}>
                    <span className={`${p.chip} ${chip.cls}`}>{chip.text}</span>
                    {left > 0 && !state.completed && (
                      <span className={p.rowButtons}>
                        <button type="button" className={p.change} disabled={!!rowBusy} onClick={() => rowAction(w, "undo")}>
                          <Undo2 size={14} aria-hidden="true" />{rowBusy === `undo-${w._id}` ? "Undoing…" : `Undo (${left}s)`}
                        </button>
                        <button type="button" className={p.textBtn} disabled={!!rowBusy} onClick={() => rowAction(w, "send")}>
                          <Send size={13} aria-hidden="true" />Send now
                        </button>
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmModal
        isOpen={confirm && !!lookup && !!next}
        title="Mark as winner?"
        confirmLabel="Yes, mark as winner"
        busyLabel="Saving…"
        busy={saving}
        error={saveError}
        onConfirm={markWinner}
        onClose={() => setConfirm(false)}
      >
        {lookup && next && (
          <p className={styles.muted} style={{ marginTop: 0 }}>
            <strong>{lookup.entry.customerName}</strong> ({lookup.entry.entryCode}) wins the <strong>{next.label}: {next.prizeDescription}</strong>.
            They get a message in {Math.round(state.undoWindowMs / 1000)} seconds; you can undo until then.
          </p>
        )}
      </ConfirmModal>

      <ConfirmModal
        isOpen={finishOpen}
        title="Finish the draw?"
        confirmLabel="Yes, finish"
        busyLabel="Finishing…"
        busy={finishing}
        error={finishError}
        onConfirm={finish}
        onClose={() => setFinishOpen(false)}
      >
        <p className={styles.muted} style={{ marginTop: 0 }}>
          {formatNumber(state.filled)} winner{state.filled === 1 ? "" : "s"} will be saved and every message sent. Picks can&rsquo;t be undone after this.
          {state.filled < state.totalSlots && ` ${formatNumber(state.totalSlots - state.filled)} prize${state.totalSlots - state.filled === 1 ? " is" : "s are"} not given out.`}
        </p>
      </ConfirmModal>
    </>,
  );
}

export default function PickWinnersPage() {
  return (
    <FlagGate>
      <PickWinners />
    </FlagGate>
  );
}
