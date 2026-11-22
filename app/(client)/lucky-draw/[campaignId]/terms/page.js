"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AlertCircle, ArrowLeft } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import ui from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import styles from "../page.module.css";

/**
 * Participation terms and privacy notice for one Lucky Draw, filled in from the campaign so the
 * dates, stores and entry rule are the real ones. Linked from the entry form's consent boxes.
 */
function Terms() {
  const { campaignId } = useParams();
  const [campaign, setCampaign] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/customer/lucky-draw/campaigns/${campaignId}`).then(setCampaign).catch((err) => setError(err.message));
  }, [campaignId]);

  useEffect(() => {
    if (campaign && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [campaign]);

  if (error) {
    return (
      <div className={styles.page}>
        <div className={styles.card}><p className={ui.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p></div>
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

  const stores = campaign.stores.map((s) => (s.city ? `${s.storeName} (${s.city})` : s.storeName)).join(", ");
  const live = campaign.drawType === "live_online";
  const perBill = campaign.entryRule === "one_per_bill";

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <Link href={`/lucky-draw/${campaignId}`} className={styles.linkButton}><ArrowLeft size={14} aria-hidden="true" />Back to the draw</Link>

        <article className={`${ui.summaryCard} ${styles.terms}`} aria-labelledby="ld-terms-title">
          <h1 className={styles.title} id="ld-terms-title">Participation terms</h1>
          <p className={ui.muted} style={{ margin: 0 }}>{campaign.name}</p>
          <ol>
            <li><strong>Who runs it.</strong> This lucky draw is run by the participating store{campaign.stores.length === 1 ? "" : "s"}: {stores}. ScratchX provides the platform used to take entries and pick winners.</li>
            <li><strong>When.</strong> Entries open {formatDateTime(campaign.startDate)} and close {formatDateTime(campaign.endDate)} (India time). Entries outside these times are not accepted.</li>
            <li>
              <strong>How to enter.</strong> Scan the Lucky Draw QR code at a participating store. With the printed QR you also enter a one-time code from the store staff.
              {campaign.mobileOtpRequired ? " You then confirm your mobile number with a code sent by SMS." : ""}
            </li>
            <li>
              <strong>How many entries.</strong>{" "}
              {perBill
                ? "Each qualifying bill gives one entry."
                : "One entry per mobile number for this draw, across all participating stores. Registering again, at any store, does not add an entry."}
            </li>
            <li>
              <strong>How winners are chosen.</strong> After entries close, winners are picked at random from all eligible entries
              {live ? " and revealed live, one prize at a time" : ""}. Each person can win at most one prize. The planned draw date is shown on the draw page; the store may change it, and the latest date is always shown there.
            </li>
            <li><strong>Registering is not winning.</strong> Your entry ID confirms your entry only.</li>
            <li><strong>Winners.</strong> Winners are told by SMS (and email, if given) with a claim code. Show the code at a participating store before it expires to collect the prize. Prizes are provided by the store.</li>
            <li><strong>Fair play.</strong> Entries with false details, someone else&rsquo;s mobile number, or that try to get around these rules can be disqualified.</li>
          </ol>
        </article>

        <article id="privacy" className={`${ui.summaryCard} ${styles.terms}`} aria-labelledby="ld-privacy-title">
          <h2 className={styles.title} id="ld-privacy-title">Privacy notice</h2>
          <ul>
            <li><strong>What we collect:</strong> your name and mobile number; your email if you give it{campaign.customerFields?.gender !== "off" || campaign.customerFields?.dateOfBirth !== "off" ? "; and any optional details the form asks for" : ""}; the store where you entered and the time.</li>
            <li><strong>Why:</strong> to run this draw: confirm your entry, stop duplicate entries, pick winners, and contact you about your entry and any prize.</li>
            <li><strong>Offers:</strong> the store sends you offers only if you ticked the separate offers box. You can enter the draw without it.</li>
            <li><strong>Who sees it:</strong> the store running the draw, and ScratchX as the platform provider. Public results show only a winner&rsquo;s first name, last initial and the last four digits of their number.</li>
            <li><strong>Questions:</strong> ask the staff at a participating store.</li>
          </ul>
        </article>
      </div>
    </div>
  );
}

export default function LuckyDrawTermsPage() {
  return (
    <FlagGate>
      <Terms />
    </FlagGate>
  );
}
