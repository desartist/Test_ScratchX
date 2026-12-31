"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChartLine, Clock, Copy, Gift, MoreVertical, PartyPopper, Pause, Pencil, Play, SquareCheckBig, Store, Ticket, Trash2, UserRound, Users } from "lucide-react";
import menuStyles from "@/components/dashboard/CampaignCardMenu.module.css";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_LABEL, daysUntil, isActiveDraw, revealDateOf } from "@/lib/luckyDraw/display";
import styles from "./LuckyDrawCard.module.css";

/** The stage's tone as the app's Badge variant (the same colours the Campaign cards use). */
export const BADGE_VARIANT = {
  open: "success",
  live: "primary",
  due: "primary",
  paused: "warning",
  scheduled: "info",
  draft: "default",
  done: "default",
  cancelled: "danger",
};

const pad2 = (n) => String(n).padStart(2, "0");
/** "22.11.2026", as in the design. */
export function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** "Entries open" → "Entries Open", as the design's badge. */
const titleCase = (text) => String(text || "").replace(/\b\w/g, (c) => c.toUpperCase());

/** The clock fact: the number in bold, then what it counts to. */
function timing(campaign, stage, now) {
  const days = (date) => daysUntil(date, now);
  const plural = (n) => `${n} day${n === 1 ? "" : "s"}`;
  switch (stage.key) {
    case "draft":
      return { bold: "Not", rest: " published" };
    case "scheduled":
      return days(campaign.startDate) === 0 ? { bold: "Opens", rest: " today" } : { bold: plural(days(campaign.startDate)), rest: " to start" };
    case "open":
    case "paused":
      if (new Date(campaign.endDate) < now) return { bold: "Entries", rest: " closed" };
      return days(campaign.endDate) === 0 ? { bold: "Closes", rest: " today" } : { bold: plural(days(campaign.endDate)), rest: " left" };
    case "closed":
      return { bold: plural(days(revealDateOf(campaign))), rest: " to draw" };
    case "due":
    case "live":
      return { bold: "Draw", rest: " day" };
    default:
      return { bold: "Ended", rest: "" };
  }
}

function CardMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (ref.current && !ref.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={menuStyles.menuContainer} ref={ref}>
      <button
        type="button"
        className={`${menuStyles.menuButton} ${styles.menuButton}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Lucky draw menu"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreVertical size={20} />
      </button>
      {open && (
        <div className={`${menuStyles.dropdown} ${styles.dropdown}`} role="menu">
          {items.map(({ key, icon: Icon, label, onSelect, danger }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              className={`${menuStyles.menuItem} ${styles.menuItem} ${danger ? menuStyles.menuItemDanger : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                onSelect();
              }}
            >
              <Icon size={17} className={danger ? menuStyles.menuIconDanger : styles.menuIcon} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Entry Progress 520 / 750", the bar and "230 entries to target"; just the count without a target. */
function EntryProgress({ entries, target }) {
  if (!target) {
    return (
      <div className={styles.progress}>
        <div className={styles.progressHead}>
          <span>Entries</span>
          <span className={styles.progressValue}>{formatNumber(entries)}</span>
        </div>
        <p className={styles.progressNote}>No entry target set</p>
      </div>
    );
  }
  const pct = Math.min(100, Math.round((entries / target) * 100));
  const left = target - entries;
  return (
    <div className={styles.progress}>
      <div className={styles.progressHead}>
        <span>Entry Progress</span>
        <span className={styles.progressValue}>{formatNumber(entries)} / {formatNumber(target)}</span>
      </div>
      <div className={styles.track} role="progressbar" aria-label="Entries towards the target" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(entries, target)}>
        <span className={styles.fill} style={{ width: `${pct}%` }} />
      </div>
      <p className={`${styles.progressLeft} ${left <= 0 ? styles.progressDone : ""}`}>
        {left > 0 ? `${formatNumber(left)} entr${left === 1 ? "y" : "ies"} to target` : "Target reached"}
      </p>
    </div>
  );
}

/**
 * One Lucky Draw in the list (the "LD_listpage" design): name, status and menu; dates; days left,
 * stores and draw type; the entry progress panel; then winners, prize pool and draw date.
 * The whole card opens the draw.
 */
export default function LuckyDrawCard({ campaign, stage, pool, now, onOpen, onAction }) {
  const time = timing(campaign, stage, now);
  const stores = campaign.storeCount || 0;
  const start = formatDate(campaign.startDate);
  const end = formatDate(campaign.endDate);
  const finished = ["completed", "cancelled", "suspended"].includes(stage.key);
  const ranOrRevealing = campaign.winnerCount > 0 || stage.key === "live";
  const canEdit = !finished && !ranOrRevealing;
  const entriesOpen = new Date(campaign.endDate) > now;
  const winners = campaign.prizeCount || 0;

  const open = useCallback(() => onOpen(campaign), [onOpen, campaign]);
  const onKeyDown = useCallback(
    (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onOpen(campaign);
      }
    },
    [onOpen, campaign],
  );
  const act = (key) => () => onAction(key, campaign);

  // The design's menu, with each item only where it can work.
  const menu = [
    { key: "entries", icon: UserRound, label: "View Entries", onSelect: act("entries") },
    canEdit && { key: "stores", icon: SquareCheckBig, label: "Assign Store", onSelect: act("stores") },
    canEdit && stage.key !== "draft" && { key: "extend", icon: Clock, label: "Extend", onSelect: act("extend") },
    canEdit && { key: "edit", icon: Pencil, label: stage.key === "draft" ? "Edit Draft" : "Edit", onSelect: act("edit") },
    campaign.status === "active" && entriesOpen && { key: "pause", icon: Pause, label: "Pause Entries", onSelect: act("pause") },
    campaign.status === "paused" && entriesOpen && { key: "resume", icon: Play, label: "Resume Entries", onSelect: act("resume") },
    { key: "stats", icon: ChartLine, label: "Stats", onSelect: act("stats") },
    { key: "clone", icon: Copy, label: "Clone", onSelect: act("clone") },
    campaign.canDelete && { key: "delete", icon: Trash2, label: "Delete", onSelect: act("delete"), danger: true },
  ].filter(Boolean);

  return (
    <div className={styles.card} onClick={open} onKeyDown={onKeyDown} role="link" tabIndex={0} aria-label={`Open ${campaign.name}`}>
      <div className={styles.cardHeader}>
        <div className={styles.headerMain}>
          <div className={styles.titleRow}>
            <h3 className={styles.name} title={campaign.name}>{campaign.name}</h3>
            <span className={`${styles.status} ${styles[`status_${stage.tone}`] || ""}`}>{titleCase(stage.label)}</span>
          </div>
          <div className={styles.dateRow}>
            {start && <p className={styles.dateRange}>{start === end ? start : <>{start}<span className={styles.dateDash}>-</span>{end}</>}</p>}
            {isActiveDraw(campaign, now) && <span className={styles.activeTag}><span className={styles.activeDot} aria-hidden="true" />Active</span>}
          </div>
        </div>
        <div className={styles.menuWrap} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} role="presentation">
          <CardMenu items={menu} />
        </div>
      </div>

      <div className={styles.metaRow}>
        <span className={styles.metaItem}>
          <Clock size={19} className={styles.metaIcon} aria-hidden="true" />
          <span><b>{time.bold}</b>{time.rest}</span>
        </span>
        <span className={styles.metaItem}>
          <Store size={19} className={styles.metaIcon} aria-hidden="true" />
          <span><b>{formatNumber(stores)}</b> Store{stores === 1 ? "" : "s"}</span>
        </span>
        <span className={styles.metaItem}>
          <Ticket size={19} className={`${styles.metaIcon} ${styles.ticketIcon}`} aria-hidden="true" />
          <b>{titleCase(DRAW_TYPE_LABEL[campaign.drawType] || "Lucky draw")}</b>
        </span>
      </div>

      <EntryProgress entries={campaign.entryCount || 0} target={campaign.entryTarget || 0} />

      <dl className={styles.stats}>
        <div>
          <dt>Total</dt>
          <dd><Users size={17} className={styles.statIcon} aria-hidden="true" />{formatNumber(winners)} Winner{winners === 1 ? "" : "s"}</dd>
        </div>
        <div>
          <dt>Prize Pool</dt>
          <dd><Gift size={17} className={styles.statIcon} aria-hidden="true" />{pool ? formatINR(pool) : "—"}</dd>
        </div>
        <div>
          <dt>Draw Date</dt>
          <dd><PartyPopper size={17} className={styles.statIcon} aria-hidden="true" />{formatDate(revealDateOf(campaign)) || "—"}</dd>
        </div>
      </dl>
    </div>
  );
}
