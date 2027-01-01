"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import { ArrowRight, CalendarDays } from "lucide-react";
import { useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { LUCKY_DRAW_ADDON_ENABLED, LUCKY_DRAW_ENABLED } from "@/lib/featureFlags";
import { dayLabel, daysText } from "@/lib/luckyDraw/addonText";
import styles from "./LuckyDrawAddonBanner.module.css";

// Whether the banner showed last time on this device, so its space is kept and the page doesn't jump.
const SHOWN_KEY = "ld-addon-banner";

/** The announcement itself. `offer` comes from the server: no number or date is written here. */
export function AddonBannerView({ offer }) {
  return (
    <section className={styles.banner} aria-labelledby="ld-addon-title">
      <div className={styles.text}>
        <span className={styles.tag}>New add-on</span>
        <h2 className={styles.title} id="ld-addon-title">Lucky Draw is here!</h2>
        <p className={styles.free}>{offer.freeEntries} free entries</p>
        <p className={styles.line}>Valid for {daysText(offer.freeDays)} after activation</p>
      </div>
      <Image className={styles.art} src="/lucky-draw/addon-gifts.webp" alt="" width={284} height={288} priority />
      <p className={`${styles.line} ${styles.date}`}><CalendarDays size={16} aria-hidden="true" />Activate by {dayLabel(offer.lastDay)}</p>
      <Link className={styles.button} href="/lucky-draws/addon">
        <span>Explore Lucky Draw</span>
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
    </section>
  );
}

/** Shown only while this retailer can activate the add-on. If it can't load, the dashboard goes on without it. */
export function AddonBanner() {
  const { data, error } = useLuckyDrawAddonQuery();
  const [shownBefore] = useState(() => {
    try {
      return window.localStorage.getItem(SHOWN_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!data) return;
    try {
      window.localStorage.setItem(SHOWN_KEY, data.state === "eligible" ? "1" : "0");
    } catch {
      // Private browsing: nothing is remembered.
    }
  }, [data]);

  if (data?.state === "eligible") return <AddonBannerView offer={data.offer} />;
  if (!data && !error && shownBefore) return <div className={styles.placeholder} aria-hidden="true" />;
  return null;
}

export default function LuckyDrawAddonBanner() {
  return LUCKY_DRAW_ENABLED && LUCKY_DRAW_ADDON_ENABLED === true ? <AddonBanner /> : null;
}
