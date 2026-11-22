"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useEffect, useMemo, useState } from "react";
import { AlertCircle, Calculator, CheckCircle2, Plus, Ticket, Trash2 } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ActionRow from "@/components/luckyDraw/ActionRow";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import PageHead from "@/components/luckyDraw/PageHead";
import { drawIcon } from "@/components/luckyDraw/icons";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatINR, formatNumber } from "@/lib/luckyDraw/calculator";
import { prizeTotals } from "@/lib/luckyDraw/prizeCategories";
import { DRAW_TYPE_LABEL, drawStage, formatDay, formatDayTime, listGroup, nextStep } from "@/lib/luckyDraw/display";
import { WIZARD_STEP_COUNT, readWizardDraft } from "@/lib/luckyDraw/wizardDraft";
import styles from "./luckyDraws.module.css";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "scheduled", label: "Scheduled" },
  { key: "done", label: "Completed" },
];

/**
 * "21 Nov – 25 Nov · 1 store · 3 prizes · 2 winners" as one line of text. Spaces inside a fact and
 * before each "·" are non-breaking, so on a phone it wraps only between facts and a dot never starts a line.
 */
const rowFacts = (c) =>
  [
    `${formatDay(c.startDate)} – ${formatDay(c.endDate)}`,
    `${formatNumber(c.storeCount || 0)} store${c.storeCount === 1 ? "" : "s"}`,
    `${formatNumber(c.prizeCount || 0)} prize${c.prizeCount === 1 ? "" : "s"}`,
    c.winnerCount > 0 ? `${formatNumber(c.winnerCount)} winner${c.winnerCount === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    // Each fact stays on one line; lines only break between facts.
    .map((fact) => fact.replace(/ /g, "\u00a0"))
    .join("\u00a0· ");

const entriesLabel = (c) => `${formatNumber(c.entryCount || 0)} ${c.entryCount === 1 ? "entry" : "entries"}`;

function FirstTime() {
  return (
    <div className={styles.empty}>
      {/* The empty-state illustration from the ScratchX design, as on Analytics and the plan screens. */}
      <Image className={styles.emptyIllustration} src="/ScratchXCampaign.svg" alt="" width={320} height={280} priority />
      <h2 className={styles.emptyTitle}>Run your first lucky draw</h2>
      {/* As in the Figma empty states: one full-width main action. */}
      <div className={styles.emptyActions}>
        <Link href="/lucky-draws/new" className={`${styles.primaryButton} ${styles.emptyCta}`}>New lucky draw</Link>
      </div>
    </div>
  );
}

function savedDraft() {
  try {
    return readWizardDraft(window.localStorage);
  } catch {
    return null;
  }
}

function LuckyDrawList() {
  const [campaigns, setCampaigns] = useState(null);
  const [error, setError] = useState("");
  const [notOwner, setNotOwner] = useState(false);
  const [filter, setFilter] = useState("all");
  const [now, setNow] = useState(null);
  // An unfinished "New lucky draw" kept on this device (see lib/luckyDraw/wizardDraft.js).
  const [draft, setDraft] = useState(null);
  // The draw whose Delete was pressed, while the owner confirms (or reads why it can't go).
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");

  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api(`/api/lucky-draws/campaigns/${deleting._id}`, { method: "DELETE" });
      setCampaigns((list) => list.filter((c) => c._id !== deleting._id));
      setNotice(`“${deleting.name}” was deleted.`);
      setDeleting(null);
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeleteBusy(false);
    }
  }
  const closeDelete = () => {
    setDeleting(null);
    setDeleteError("");
  };

  useEffect(() => {
    let cancelled = false;
    api("/api/lucky-draws/campaigns")
      .then((data) => {
        if (cancelled) return;
        setNow(new Date());
        setCampaigns(data);
        setDraft(savedDraft());
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 403) setNotOwner(true);
        else setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(
    () =>
      (campaigns || []).map((c) => {
        const stage = drawStage(c, { now: now || new Date() });
        return { campaign: c, stage, group: listGroup(stage), pool: prizeTotals(c.prizeTiers || []).totalValue };
      }),
    [campaigns, now],
  );
  const counts = FILTERS.reduce((acc, f) => ({ ...acc, [f.key]: f.key === "all" ? rows.length : rows.filter((r) => r.group === f.key).length }), {});
  const shown = filter === "all" ? rows : rows.filter((r) => r.group === filter);
  const totals = (campaigns || []).reduce(
    (t, c) => ({
      campaigns: t.campaigns + 1,
      active: t.active + (c.status === "active" ? 1 : 0),
      entries: t.entries + (c.entryCount || 0),
      eligible: t.eligible + (c.eligibleCount || 0),
      winners: t.winners + (c.winnerCount || 0),
    }),
    { campaigns: 0, active: 0, entries: 0, eligible: 0, winners: 0 },
  );

  // Staff land here from old links: send them to what they can do at the counter.
  if (notOwner) {
    return (
      <div className={`${styles.container} ${styles.containerCentered}`}>
        <div className={styles.column}>
          <PageHead title="Lucky draws" />
          <div className={styles.rowList}>
            <ActionRow icon={Plus} label="Customer QR & codes" href="/lucky-draws/qr" />
            <ActionRow icon={Ticket} label="Redeem a prize" href="/lucky-draws/redeem" />
          </div>
        </div>
      </div>
    );
  }

  const hasDraws = campaigns?.length > 0;

  return (
    <div className={`${styles.container} ${styles.containerCentered}`}>
      <div className={styles.column}>
        <PageHead
          title="Lucky draws"
          aside={hasDraws && <Link href="/lucky-draws/new" className={styles.primaryButton}><Plus size={16} aria-hidden="true" />New lucky draw</Link>}
        >
          <Link href="/lucky-draws/calculator" className={styles.textLink}><Calculator size={15} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 6 }} />Prize calculator</Link>
        </PageHead>

        {draft && (
          <div className={styles.draftBanner} role="status">
            <span>
              <strong>Unfinished lucky draw{draft.form.name.trim() ? `: ${draft.form.name.trim()}` : ""}</strong>
              <span className={styles.cellSub}>Saved {formatDayTime(draft.savedAt)} · step {draft.step} of {WIZARD_STEP_COUNT}</span>
            </span>
            <Link href="/lucky-draws/new" className={styles.primaryButton}>Continue</Link>
          </div>
        )}
        {error && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{error}</p>}
        {notice && <div className={styles.okBox} role="status"><CheckCircle2 size={18} aria-hidden="true" /><span>{notice}</span></div>}
        {!campaigns && !error && <p className={styles.loading}>Loading…</p>}
        {campaigns && campaigns.length === 0 && <FirstTime />}

        {hasDraws && (
          <>
            <dl className={`${styles.statCards} ${styles.statCardsFive}`} aria-label="Lucky draw totals">
              {[
                ["Lucky draws", totals.campaigns],
                ["Active", totals.active],
                ["Entries", totals.entries],
                ["Eligible", totals.eligible],
                ["Winners", totals.winners],
              ].map(([label, value]) => (
                <div key={label} className={styles.statCard}>
                  <dt>{label}</dt>
                  <dd>{formatNumber(value)}</dd>
                </div>
              ))}
            </dl>

            {/* The app's standard pill filters (as on Campaigns): they scroll sideways on phones instead of squeezing. */}
            <div className={styles.tabs} role="tablist" aria-label="Filter lucky draws">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.key}
                  className={`${styles.tab} ${filter === f.key ? styles.tabOn : ""}`}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label} <span className={styles.tabCount}>{counts[f.key]}</span>
                </button>
              ))}
            </div>

            {shown.length === 0 ? (
              <p className={styles.muted} style={{ textAlign: "center" }}>No lucky draws here.</p>
            ) : (
              <div className={styles.rowList}>
                {shown.map(({ campaign, stage, pool }) => {
                  const Icon = drawIcon(campaign.drawType);
                  return (
                    <div key={campaign._id} className={styles.rowWithAction}>
                    <Link href={`/lucky-draws/${campaign._id}`} className={`${styles.row} ${styles.rowAction}`}>
                      <span className={styles.rowIcon}><Icon size={20} aria-hidden="true" /></span>
                      <span className={styles.rowMain}>
                        <strong>{campaign.name}</strong>
                        <span className={styles.rowMeta}>
                          <span className={`${styles.pill} ${styles[`pill_${stage.tone}`]}`}>{stage.label}</span>
                          {DRAW_TYPE_LABEL[campaign.drawType] || "Lucky draw"}
                        </span>
                        <span className={styles.rowNext}>{nextStep(campaign, stage, now || undefined)}</span>
                        <span className={styles.rowFacts}>{rowFacts(campaign)}</span>
                      </span>
                      <span className={styles.rowSide}>
                        <strong>{pool ? formatINR(pool) : "—"}</strong>
                        <span>{entriesLabel(campaign)}</span>
                      </span>
                    </Link>
                    <button
                      type="button"
                      className={styles.rowDelete}
                      onClick={() => setDeleting(campaign)}
                      aria-label={`Delete ${campaign.name}`}
                      title={campaign.canDelete ? "Delete" : "Can’t be deleted"}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className={`${styles.wizardFoot} ${styles.phoneFoot}`}>
              <Link href="/lucky-draws/new" className={styles.primaryButton}><Plus size={16} aria-hidden="true" />New lucky draw</Link>
            </div>

            <ConfirmModal
              isOpen={!!deleting && deleting.canDelete}
              title="Delete this lucky draw?"
              confirmLabel="Delete"
              busyLabel="Deleting…"
              busy={deleteBusy}
              error={deleteError}
              danger
              onConfirm={confirmDelete}
              onClose={closeDelete}
            >
              {deleting && (
                <p className={styles.muted} style={{ margin: 0 }}>
                  <strong>{deleting.name}</strong> will be removed for good, with its QR codes. Nobody has entered it yet. This can&rsquo;t be undone.
                </p>
              )}
            </ConfirmModal>

            <ConfirmModal
              isOpen={!!deleting && !deleting.canDelete}
              title="This lucky draw can’t be deleted"
              cancelLabel="Close"
              confirmLabel={deleting && ["active", "paused", "draft"].includes(deleting.status) ? "Open to cancel it" : "Open the draw"}
              onConfirm={() => {
                const id = deleting._id;
                closeDelete();
                window.location.assign(`/lucky-draws/${id}`);
              }}
              onClose={closeDelete}
            >
              {deleting && (
                <p className={styles.muted} style={{ margin: 0 }}>
                  {deleting.status === "suspended"
                    ? "It is suspended by ScratchX. Contact support."
                    : deleting.status === "ended" || deleting.winnerCount > 0
                      ? "It has finished, so it is kept for your records (entries, winners and claims)."
                      : `Customers have already entered it (${formatNumber(deleting.entryCount || 0)}), so it is kept for their records. You can cancel it instead from its page.`}
                </p>
              )}
            </ConfirmModal>
          </>
        )}
      </div>
    </div>
  );
}

export default function LuckyDrawsPage() {
  return (
    <FlagGate>
      <LuckyDrawList />
    </FlagGate>
  );
}
