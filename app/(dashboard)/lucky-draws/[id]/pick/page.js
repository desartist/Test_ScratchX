"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, Clock, Hash, Lock, Search, Store, Trophy, UserPlus, Users, X } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import FieldError from "@/components/luckyDraw/FieldError";
import { focusFirstError } from "@/components/luckyDraw/focusFirstError";
import { levelIcon } from "@/components/luckyDraw/icons";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { prizeLevelLabel, formatDayTime, maskPhone } from "@/lib/luckyDraw/display";
import styles from "../../luckyDraws.module.css";
import p from "./pick.module.css";
const slotId = (key) => `ld-slot-${key}`;
const entryLabel = (e) => e.entryCode || `#${e.entryNumber}`;
/** "Abhishek Pratap Singh" → "AS". */
const initials = (name = "") => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};
const tier = (rank) => p[`tier${Math.min(rank, 4)}`];

/** One slot per winner, grand prize first: [{ key: '1-0', rank: 1, n: 1 }, { key: '2-0', rank: 2, n: 1 }, …]. */
function slotsOf(prizeTiers) {
  return [...prizeTiers]
    .sort((a, b) => a.rank - b.rank)
    .flatMap((prize) => Array.from({ length: prize.quantity || 1 }, (_, i) => ({ key: `${prize.rank}-${i}`, rank: prize.rank, n: i + 1 })));
}

function EntrySearch({ campaignId, takenPhones, onPick, onCancel }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api(`/api/lucky-draws/campaigns/${campaignId}/entries?limit=10&q=${encodeURIComponent(q.trim())}`)
        .then((data) => {
          if (cancelled) return;
          setResults(data.entries);
          setError("");
        })
        .catch((err) => {
          if (!cancelled) setError(err.message);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [campaignId, q]);

  return (
    <div className={p.search}>
      <div className={p.searchRow}>
        <Search size={18} aria-hidden="true" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, mobile or entry ID" aria-label="Search entries" />
        <button type="button" className={p.searchClose} onClick={onCancel} aria-label="Close search"><X size={16} aria-hidden="true" /></button>
      </div>
      {error && <p className={styles.fieldError} role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}
      {!results && !error && <p className={p.searchNote}>Loading entries…</p>}
      {results && results.length === 0 && <p className={p.searchNote}>No entries match.</p>}
      {results && results.length > 0 && (
        <ul className={p.results}>
          {results.map((e) => {
            const taken = takenPhones.has(e.customerPhone);
            return (
              <li key={e._id}>
                <button type="button" className={p.result} disabled={taken} onClick={() => onPick(e)}>
                  <span className={p.avatar} aria-hidden="true">{initials(e.customerName)}</span>
                  <span className={p.who}>
                    <strong>{e.customerName}</strong>
                    <span>{[entryLabel(e), maskPhone(e.customerPhone), e.storeName].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className={taken ? p.takenTag : p.pickTag}>{taken ? "Already a winner" : "Pick"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PickWinners() {
  const { id } = useParams();
  const router = useRouter();
  const [detail, setDetail] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [picks, setPicks] = useState({});
  const [open, setOpen] = useState(null);
  const [errors, setErrors] = useState({});
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    api(`/api/lucky-draws/campaigns/${id}`).then(setDetail).catch((err) => setLoadError(err.message));
  }, [id]);

  const shell = (content, head = null) => (
    <div className={p.page}>
      <div className={p.shell}>
        <Link href={`/lucky-draws/${id}`} className={p.back}><ChevronLeft size={16} aria-hidden="true" />Back to the draw</Link>
        {head || (
          <div className={p.head}>
            <h1>Pick winners</h1>
          </div>
        )}
        {content}
      </div>
    </div>
  );

  if (!detail) {
    return shell(
      loadError ? (
        <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{loadError}</p>
      ) : (
        <div className={p.skeleton} aria-busy="true" aria-label="Loading"><span /><span /><span /></div>
      ),
    );
  }

  const { campaign, openDraw } = detail;
  const stop = (icon, title, message) =>
    shell(
      <section className={p.stop}>
        <span className={p.stopIcon}>{icon}</span>
        <strong>{title}</strong>
        <span>{message}</span>
        <Link href={`/lucky-draws/${id}`} className={p.secondary}>Back to the draw</Link>
      </section>,
    );
  if (campaign.drawType !== "physical") return stop(<Lock size={24} aria-hidden="true" />, "Winners are picked automatically", "Only physical draws have their winners picked by hand.");
  if (!openDraw) return stop(<CheckCircle2 size={24} aria-hidden="true" />, "Winners already saved", "The winners of this draw are already saved. See them on the Winners tab.");
  if (new Date(campaign.endDate) > new Date()) return stop(<Clock size={24} aria-hidden="true" />, "Entries are still open", `You can pick the winners once entries close on ${formatDayTime(campaign.endDate)}.`);

  const prizes = [...campaign.prizeTiers].sort((a, b) => a.rank - b.rank);
  const slots = slotsOf(prizes);
  const people = openDraw.customerCount ?? 0;
  const required = Math.min(slots.length, people);
  const takenPhones = new Set(Object.values(picks).map((e) => e.customerPhone));
  const pickedCount = slots.slice(0, required).filter((slot) => picks[slot.key]).length;
  const progress = required ? Math.round((pickedCount * 100) / required) : 0;

  const choose = (key, entry) => {
    setPicks((p) => ({ ...p, [key]: entry }));
    setOpen(null);
    setErrors((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });
  };
  const change = (key) => {
    setPicks((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
    setOpen(key);
  };

  function review() {
    const missing = {};
    slots.slice(0, required).forEach((slot) => {
      if (!picks[slot.key]) missing[slot.key] = "Pick a winner for this prize.";
    });
    setErrors(missing);
    if (Object.keys(missing).length) {
      window.requestAnimationFrame(() => focusFirstError(missing, slotId));
      return;
    }
    setSaveError("");
    setConfirm(true);
  }

  async function saveWinners() {
    setSaving(true);
    setSaveError("");
    try {
      await api(`/api/lucky-draws/draws/${openDraw._id}/picks`, {
        method: "POST",
        body: { picks: slots.slice(0, required).map((slot) => ({ rank: slot.rank, entryId: picks[slot.key]._id })) },
      });
      router.push(`/lucky-draws/${id}?picked=1`);
    } catch (err) {
      setSaveError(err.message);
      setSaving(false);
    }
  }

  return shell(
    <>
      {required === 0 && (
        <section className={p.stop}>
          <span className={p.stopIcon}><Users size={24} aria-hidden="true" /></span>
          <strong>Nobody entered</strong>
          <span>There&rsquo;s no one to pick for this draw.</span>
        </section>
      )}
      {required > 0 && required < slots.length && (
        <p className={p.warn}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Only {people} customer{people === 1 ? "" : "s"} entered: pick {required} winner{required === 1 ? "" : "s"} from the Grand Prize down. The rest aren&rsquo;t given out.</span>
        </p>
      )}

      {prizes.map((prize) => {
        const Icon = levelIcon(prize.rank);
        const quantity = prize.quantity || 1;
        return (
          <section key={prize.rank} className={p.prize} aria-labelledby={`ld-pick-${prize.rank}`}>
            <header className={p.prizeHead}>
              <span className={`${p.prizeIcon} ${tier(prize.rank)}`}><Icon size={22} aria-hidden="true" /></span>
              <span className={p.prizeTitle}>
                <span className={`${p.levelTag} ${tier(prize.rank)}`} id={`ld-pick-${prize.rank}`}>{prizeLevelLabel(prize.rank)}</span>
                <strong>{prize.prizeDescription}</strong>
              </span>
              <span className={p.prizeValue}>
                <strong>{formatINR(prize.prizeValue || 0)}</strong>
                <span>{quantity === 1 ? "1 winner" : `${formatNumber(quantity)} winners`}</span>
              </span>
            </header>
            <ul className={p.slots}>
              {slots.filter((slot) => slot.rank === prize.rank).map((slot) => {
                const usable = slots.indexOf(slot) < required;
                const picked = picks[slot.key];
                const label = quantity > 1 ? `Winner ${slot.n}` : "Winner";
                return (
                  <li key={slot.key} className={p.slotItem}>
                    <div id={slotId(slot.key)} tabIndex={-1} className={`${p.slot} ${errors[slot.key] ? p.slotError : ""}`}>
                      {!usable ? (
                        <div className={`${p.slotRow} ${p.slotOff}`}>
                          <span className={p.slotNo}>{slot.n}</span>
                          <span className={p.who}><strong>{label}</strong><span>Not given out (too few entries)</span></span>
                        </div>
                      ) : picked ? (
                        <div className={`${p.slotRow} ${p.slotPicked}`}>
                          <span className={`${p.avatar} ${p.avatarPicked}`} aria-hidden="true">{initials(picked.customerName)}</span>
                          <span className={p.who}>
                            <strong>{picked.customerName}</strong>
                            <span className={p.slotFacts}>
                              <span><Hash size={12} aria-hidden="true" />{entryLabel(picked)}</span>
                              <span>{maskPhone(picked.customerPhone)}</span>
                              {picked.storeName && <span><Store size={12} aria-hidden="true" />{picked.storeName}</span>}
                            </span>
                          </span>
                          <button type="button" className={p.change} onClick={() => change(slot.key)}>Change</button>
                        </div>
                      ) : open === slot.key ? (
                        <EntrySearch campaignId={id} takenPhones={takenPhones} onPick={(entry) => choose(slot.key, entry)} onCancel={() => setOpen(null)} />
                      ) : (
                        <button type="button" className={p.choose} onClick={() => setOpen(slot.key)}>
                          <span className={p.slotNo}>{slot.n}</span>
                          <span className={p.who}><strong>{label}</strong><span>Not picked yet</span></span>
                          <span className={p.chooseTag}><UserPlus size={16} aria-hidden="true" />Choose</span>
                        </button>
                      )}
                    </div>
                    <FieldError message={errors[slot.key]} />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {required > 0 && (
        <div className={`${styles.wizardFoot} ${p.foot}`}>
          <Link href={`/lucky-draws/${id}`} className={styles.secondaryButton}>Cancel</Link>
          <button type="button" className={styles.primaryButton} onClick={review}><Trophy size={16} aria-hidden="true" />Save and notify winners</button>
        </div>
      )}

      <ConfirmModal
        isOpen={confirm}
        title="Save the winners?"
        confirmLabel="Yes, save and notify"
        busyLabel="Saving…"
        busy={saving}
        error={saveError}
        onConfirm={saveWinners}
        onClose={() => setConfirm(false)}
      >
        <p className={styles.muted} style={{ marginTop: 0 }}>Each winner gets a message with a claim code. This can&rsquo;t be undone.</p>
        <ul className={p.confirmList}>
          {slots.slice(0, required).map((slot) => (
            <li key={slot.key}>
              <span className={`${p.levelTag} ${tier(slot.rank)}`}>{prizeLevelLabel(slot.rank)}</span>
              <span><strong>{picks[slot.key]?.customerName}</strong> · {picks[slot.key] ? entryLabel(picks[slot.key]) : ""}</span>
            </li>
          ))}
        </ul>
      </ConfirmModal>
    </>,
    <div className={p.head}>
      <h1>Pick winners</h1>
      <p>{campaign.name}</p>
      <div className={p.progressCard}>
        <div className={p.progressTop}>
          <span><strong>{formatNumber(pickedCount)}</strong> of {formatNumber(required)} winners picked</span>
          <span className={p.facts}>
            <span><Users size={14} aria-hidden="true" />{formatNumber(openDraw.entryCount)} entries</span>
            <span><Trophy size={14} aria-hidden="true" />One win per customer</span>
          </span>
        </div>
        <div className={p.progressBar} aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
      </div>
    </div>,
  );
}

export default function PickWinnersPage() {
  return (
    <FlagGate>
      <PickWinners />
    </FlagGate>
  );
}
