"use client";

import React from "react";
import PageHead from "@/components/luckyDraw/PageHead";
import { useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { ADDON_TERMS_APPROVED, addonTerms } from "@/lib/luckyDraw/addonTerms";
import { ADDON_PATH, FailedScreen, LoadingScreen, NoticeScreen } from "./AddonScreens";
import s from "./addon.module.css";

/** The add-on's terms, filled in with the real offer. */
export default function AddonTerms() {
  const { data, error, refetch, isFetching } = useLuckyDrawAddonQuery();
  if (!data) {
    if (error?.status === 403) return <NoticeScreen state="not_owner" />;
    return error ? <FailedScreen message={error.message} onRetry={() => refetch()} busy={isFetching} /> : <LoadingScreen />;
  }
  if (!data.offer) return <NoticeScreen state="unavailable" />;
  return (
    <div className={s.page}>
      <PageHead title="Lucky Draw add-on terms" back={{ href: ADDON_PATH, label: "Back to Lucky Draw" }} />
      <div className={s.body}>
        {!ADDON_TERMS_APPROVED && <p className={s.deadline}>Draft: these terms are waiting for ScratchX&rsquo;s approval.</p>}
        {addonTerms(data.offer, data.pricing).map((section) => (
          <section key={section.title} className={s.terms}>
            <h2>{section.title}</h2>
            <ul>{section.points.map((point) => <li key={point}>{point}</li>)}</ul>
          </section>
        ))}
        <p className={s.footNote}>Version {data.offer.termsVersion}</p>
      </div>
    </div>
  );
}
