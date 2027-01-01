"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, ChevronRight, Megaphone, ShieldCheck, Ticket, Wallet } from "lucide-react";
import { useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { useLuckyDrawCardQuery } from "@/hooks/queries/useLuckyDrawCardQuery";
import { dayLabel, entriesMessage, priceLine } from "@/lib/luckyDraw/addonText";
import { pluralEntries } from "@/lib/luckyDraw/clientApi";
import { IS_DEMO } from "@/lib/demoMode";
import { formatDay } from "@/lib/luckyDraw/display";
import { ADDON_PATH, FailedScreen, LoadingScreen, NoticeScreen, Screen, USAGE_PATH } from "./AddonScreens";
import { EntriesNoticeView } from "./EntriesNotice";
import s from "./addon.module.css";
import u from "./usage.module.css";

export const HISTORY_PATH = `${USAGE_PATH}/history`;
// Entries can't be bought in the app yet (step 6 of the brief): support instead of "Purchase Entries".
const SUPPORT = { href: "/support", label: "Contact support" };

/** The free entries: how many are left, the bar, and until when. */
function FreeCard({ free }) {
  const unused = free.granted - free.used;
  return (
    <section className={u.free} aria-label="Free entries">
      <div className={u.freeTop}><span className={s.ticket}><Ticket size={24} aria-hidden="true" /></span><span>Free allowance</span></div>
      <p className={u.count}><strong>{free.left}</strong> / {free.granted}</p>
      <p>Free entries remaining</p>
      <div className={u.track} aria-hidden="true"><span style={{ width: `${(free.left / free.granted) * 100}%` }} /></div>
      <div className={u.split}><span>{free.used} used</span><span>{free.left} available</span></div>
      <p className={u.valid}>
        <CalendarDays size={19} aria-hidden="true" />
        <span><strong>{free.expired ? "Ended on" : "Valid until"} {dayLabel(free.lastDay)}</strong>{free.expired && unused > 0 ? ` · ${pluralEntries(unused)} not used` : ""}</span>
      </p>
    </section>
  );
}

/** `card` is GET /api/lucky-draws/active; undefined while it loads or when it can't. */
function DrawCard({ card }) {
  if (!card) return <div className={s.bone} aria-hidden="true" />;
  if (card.state === "none") {
    return (
      <div className={u.noDraw}>
        <span className={s.icon}><Megaphone size={22} aria-hidden="true" /></span>
        <strong>No live Lucky Draw</strong>
        <p>Create a campaign to start accepting customer entries.</p>
        <Link className={s.primary} href="/lucky-draws/new"><span>Create Campaign</span><ArrowRight size={19} aria-hidden="true" /></Link>
      </div>
    );
  }
  const { draw } = card;
  return (
    <Link className={u.draw} href={`/lucky-draws/${draw.id}`}>
      <span className={s.icon}><Megaphone size={22} aria-hidden="true" /></span>
      <span><strong>{draw.name}</strong><span>{card.state === "open" ? `Entries close ${formatDay(draw.endDate)}` : `Entries open ${formatDay(draw.startDate)}`}</span></span>
      <ChevronRight size={20} aria-hidden="true" />
    </Link>
  );
}

/** Plan & Usage as drawn (screen 06 of the owner's design). */
export function UsageView({ status, card }) {
  const { free, paidLeft, pricing, state } = status;
  const message = entriesMessage(status);
  return (
    <Screen title="Lucky Draw" back={{ href: "/lucky-draws", label: "Back to Lucky Draws" }}>
      <div className={u.head}>
        <div><h2 className={s.heading}>Plan &amp; Usage</h2><p className={s.lead}>Manage your Lucky Draw entries.</p></div>
        {state === "active" ? <span className={s.active}>Active</span> : <span className={u.none}>No entries left</span>}
      </div>
      {message && <EntriesNoticeView message={message} action={IS_DEMO ? null : SUPPORT} />}
      {free && <FreeCard free={free} />}
      <section className={u.paid} aria-label="Paid entries">
        <span className={s.icon}><Wallet size={22} aria-hidden="true" /></span>
        <div><strong>Paid entries</strong><span>Available balance</span></div>
        <strong className={u.paidCount}>{paidLeft}</strong>
        <p>{priceLine(pricing)}</p>
        {!message && !IS_DEMO && <Link className={s.secondary} href={SUPPORT.href}>{SUPPORT.label}</Link>}
      </section>
      <section className={u.draws}>
        <h3>Lucky Draw campaigns</h3>
        <DrawCard card={card} />
      </section>
      <Link className={s.link} href={HISTORY_PATH}>View entry history<ChevronRight size={17} aria-hidden="true" /></Link>
      <p className={s.quiet}><ShieldCheck size={19} aria-hidden="true" />Confirmed entries stay saved after free validity ends.</p>
    </Screen>
  );
}

/** Loads the page; who has not activated the add-on goes to it. */
export default function UsagePage() {
  const router = useRouter();
  const { data: status, error, refetch, isFetching } = useLuckyDrawAddonQuery();
  const activated = ["active", "no_credits"].includes(status?.state);
  const { data: card } = useLuckyDrawCardQuery({ enabled: activated });

  const goActivate = !!status && !activated && status.state !== "unlimited";
  useEffect(() => {
    if (goActivate) router.replace(ADDON_PATH);
  }, [goActivate, router]);

  if (!status) {
    if (error?.status === 403) return <NoticeScreen state="not_owner" />;
    if (error) return <FailedScreen message={error.message} onRetry={() => refetch()} busy={isFetching} />;
    return <LoadingScreen />;
  }
  if (status.state === "unlimited") return <NoticeScreen state="unlimited" untilDay={status.untilDay} />;
  return activated ? <UsageView status={status} card={card} /> : <LoadingScreen />;
}
