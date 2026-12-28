"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  Database,
  Eye,
  HelpCircle,
  Megaphone,
  ScrollText,
  Shuffle,
  Store,
  Target,
  Ticket,
  UserCheck,
} from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import { api, formatDateTime } from "@/lib/luckyDraw/clientApi";
import { TERMS_VERSION } from "@/lib/luckyDraw/constants";
import t from "./terms.module.css";

/**
 * Participation terms and privacy notice for one Lucky Draw, filled in from the campaign so the
 * dates, stores and entry rule are the real ones. Linked from the entry form's consent box.
 * Styled as the customer entry page (Poppins, navy and orange on white).
 */
function Terms() {
  const { campaignId } = useParams();
  const [campaign, setCampaign] = useState(null);
  const [error, setError] = useState("");
  const back = `/lucky-draw/${campaignId}`;

  useEffect(() => {
    api(`/api/customer/lucky-draw/campaigns/${campaignId}`).then(setCampaign).catch((err) => setError(err.message));
  }, [campaignId]);

  useEffect(() => {
    if (campaign && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [campaign]);

  if (error || !campaign) {
    return (
      <div className={t.page}>
        <div className={t.shell}>
          <Link href={back} className={t.back}><ArrowLeft size={16} aria-hidden="true" />Back to the draw</Link>
          {error ? (
            <p className={t.error} role="alert"><AlertCircle size={18} aria-hidden="true" />{error}</p>
          ) : (
            <div className={t.skeleton} aria-busy="true" aria-label="Loading"><span /><span /><span /></div>
          )}
        </div>
      </div>
    );
  }

  const stores = campaign.stores.map((s) => (s.city ? `${s.storeName} (${s.city})` : s.storeName)).join(", ");
  const live = campaign.drawType === "live_online";
  const perBill = campaign.entryRule === "one_per_bill";
  const asksMore = campaign.customerFields?.gender !== "off" || campaign.customerFields?.dateOfBirth !== "off";

  const terms = [
    { title: "Who runs it", body: `This lucky draw is run by the participating store${campaign.stores.length === 1 ? "" : "s"}: ${stores}. ScratchX provides the platform used to take entries and pick winners.` },
    { title: "When", body: `Entries open ${formatDateTime(campaign.startDate)} and close ${formatDateTime(campaign.endDate)} (India time). Entries outside these times are not accepted.` },
    {
      title: "How to enter",
      body: `Scan the live Lucky Draw QR code on the screen at a participating store. Each code works for one customer and one entry.${campaign.codeChannel === "whatsapp" ? " You then confirm your entry with a 6-digit code sent to your mobile on WhatsApp." : ""}`,
    },
    {
      title: "How many entries",
      body: perBill
        ? "Each qualifying bill gives one entry."
        : "One entry per mobile number for this draw, across all participating stores. Registering again, at any store, does not add an entry.",
    },
    {
      title: "How winners are chosen",
      body: `After entries close, winners are picked at random from all eligible entries${live ? " and revealed live, one prize at a time" : ""}. Each person can win at most one prize. The planned draw date is shown on the draw page; the store may change it, and the latest date is always shown there.`,
    },
    { title: "Registering is not winning", body: "Your ticket number confirms your entry only." },
    {
      title: "Messages about your entry",
      body: `${perBill ? "Each entry has its own ticket number. " : ""}If you gave an email, we send ${perBill ? "each ticket" : "your ticket"}, a reminder before the draw, any change of date and the result there. We may also message your verified mobile number on WhatsApp about your entry, the draw and any prize.`,
    },
    { title: "Winners", body: "Winners are told on their mobile number or by email how to claim. Claim, and show your claim code at a participating store, before it expires to collect the prize. Prizes are provided by the store." },
    { title: "Fair play", body: "Entries with false details, someone else’s mobile number, or that try to get around these rules can be disqualified." },
  ];

  const privacy = [
    { icon: Database, title: "What we collect", body: `Your name, mobile number and, if you give it, your email${asksMore ? ", and any optional details the form asks for" : ""}; the store where you entered and the time.` },
    { icon: Target, title: "Why", body: "To run this draw: confirm your entry, stop duplicate entries, pick winners, and contact you by WhatsApp, SMS or email about your entry and any prize." },
    { icon: Megaphone, title: "Offers", body: "The store sends you offers only if you agreed to receive them. You can enter the draw without it." },
    { icon: Eye, title: "Who sees it", body: "The store running the draw, ScratchX as the platform provider, and the services that deliver our WhatsApp messages, SMS and emails. Public results show only a winner’s first name, last initial and the last four digits of their number." },
    { icon: HelpCircle, title: "Questions", body: "Ask the staff at a participating store." },
  ];

  return (
    <div className={t.page}>
      <div className={t.shell}>
        <Link href={back} className={t.back}><ArrowLeft size={16} aria-hidden="true" />Back to the draw</Link>

        <header className={t.header}>
          <span className={t.headerIcon}><ScrollText size={24} aria-hidden="true" /></span>
          <h1 className={t.title}>Terms &amp; Privacy</h1>
          <p className={t.drawName}>{campaign.name}</p>
          <div className={t.chips}>
            <span className={t.chip}><CalendarDays size={14} aria-hidden="true" />Closes {formatDateTime(campaign.endDate)}</span>
            <span className={t.chip}><Store size={14} aria-hidden="true" />{campaign.stores.length} store{campaign.stores.length === 1 ? "" : "s"}</span>
          </div>
        </header>

        {/* The three things every customer should know, before the full text. */}
        <ul className={t.keyPoints} aria-label="Key points">
          <li><span className={t.keyIcon}><UserCheck size={18} aria-hidden="true" /></span><strong>{perBill ? "One entry per bill" : "One entry per customer"}</strong></li>
          <li><span className={t.keyIcon}><Shuffle size={18} aria-hidden="true" /></span><strong>Winners picked at random</strong></li>
          <li><span className={t.keyIcon}><Ticket size={18} aria-hidden="true" /></span><strong>Registering isn&rsquo;t winning</strong></li>
        </ul>

        <nav className={t.jump} aria-label="Sections">
          <a href="#terms">Participation terms</a>
          <a href="#privacy">Privacy notice</a>
        </nav>

        <section id="terms" className={t.card} aria-labelledby="ld-terms-title">
          <h2 className={t.cardTitle} id="ld-terms-title">Participation terms</h2>
          <ol className={t.numbered}>
            {terms.map((item, i) => (
              <li key={item.title}>
                <span className={t.num} aria-hidden="true">{i + 1}</span>
                <span className={t.itemText}><strong>{item.title}</strong><span>{item.body}</span></span>
              </li>
            ))}
          </ol>
        </section>

        <section id="privacy" className={t.card} aria-labelledby="ld-privacy-title">
          <h2 className={t.cardTitle} id="ld-privacy-title">Privacy notice</h2>
          <ul className={t.iconList}>
            {privacy.map(({ icon: Icon, title, body }) => (
              <li key={title}>
                <span className={t.itemIcon}><Icon size={18} aria-hidden="true" /></span>
                <span className={t.itemText}><strong>{title}</strong><span>{body}</span></span>
              </li>
            ))}
          </ul>
        </section>

        <p className={t.version}>Terms version {TERMS_VERSION}</p>
        <Link href={back} className={t.cta}>Back to the draw</Link>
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
