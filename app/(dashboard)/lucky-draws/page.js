"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calculator, Plus, Search, Ticket, X } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ActionRow from "@/components/luckyDraw/ActionRow";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import useActivateDraw, { NO_ENTRIES_YET } from "@/components/luckyDraw/useActivateDraw";
import LuckyDrawCard from "@/components/luckyDraw/LuckyDrawCard";
import PageHead from "@/components/luckyDraw/PageHead";
import EntriesNotice from "@/components/luckyDraw/addon/EntriesNotice";
import tabStyles from "@/components/dashboard/FilterTabs.module.css";
import { SkeletonCardList } from "@/components/ui/SkeletonCard";
import Snackbar from "@/components/ui/Snackbar";
import { api } from "@/lib/luckyDraw/clientApi";
import { formatNumber } from "@/lib/luckyDraw/calculator";
import { prizeTotals } from "@/lib/luckyDraw/prizeCategories";
import { daysUntil, drawStage, formatDayTime, isActiveDraw } from "@/lib/luckyDraw/display";
import { WIZARD_STEP_COUNT, readWizardDraft } from "@/lib/luckyDraw/wizardDraft";
import styles from "./luckyDraws.module.css";
import list from "./list.module.css";

// The "LD_listpage" design's tabs. Each draw is in exactly one. Scheduled and Drafts only show when
// they hold something; Entries Closing carries a red count, as it needs the owner's attention.
const FILTERS = [
  { key: "active", label: "Active" },
  { key: "closing", label: "Entries Closing", alert: true },
  { key: "upcoming", label: "Draw Upcoming" },
  { key: "scheduled", label: "Scheduled", hideEmpty: true },
  { key: "draft", label: "Drafts", hideEmpty: true },
  { key: "done", label: "Completed" },
];
// Entries closing within this many days (today included) count as "Entries Closing".
const CLOSING_DAYS = 3;

function groupOf(campaign, stage, now) {
  switch (stage.key) {
    case "draft":
      return "draft";
    case "scheduled":
      return "scheduled";
    case "open":
      return daysUntil(campaign.endDate, now) <= CLOSING_DAYS ? "closing" : "active";
    case "paused":
      return new Date(campaign.endDate) > now ? "active" : "upcoming";
    case "closed":
    case "due":
    case "live":
      return "upcoming";
    case "suspended":
      return "active";
    default:
      return "done";
  }
}

/** No lucky draws yet: the "LD_Empty_State" design (drum illustration, one main action, calculator link). */
function FirstTime() {
  return (
    <div className={list.emptyState}>
      <Image className={list.emptyArt} src="/lucky-draw/empty-state.webp" alt="" width={1174} height={939} priority />
      <h1 className={list.emptyTitle}>No lucky draws yet</h1>
      <p className={list.emptyText}>Run physical or online Lucky Draw campaigns</p>
      <Link href="/lucky-draws/new" className={list.emptyCta}>Create Lucky Draw</Link>
      <Link href="/lucky-draws/calculator" className={list.emptyLink}>Use Prize Calculator</Link>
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
  const router = useRouter();
  const [campaigns, setCampaigns] = useState(null);
  const [error, setError] = useState("");
  const [notOwner, setNotOwner] = useState(false);
  // null until the owner picks a tab: then the first tab with draws in it is shown.
  const [filter, setFilter] = useState(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef(null);
  const [now, setNow] = useState(null);
  // An unfinished "New lucky draw" kept on this device (see lib/luckyDraw/wizardDraft.js).
  const [draft, setDraft] = useState(null);
  // The draw whose Delete was pressed, while the owner confirms (or reads why it can't go).
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [snackbar, setSnackbar] = useState(null);
  const closeSnackbar = useCallback(() => setSnackbar(null), []);
  const { activate, switchBox } = useActivateDraw();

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

  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api(`/api/lucky-draws/campaigns/${deleting._id}`, { method: "DELETE" });
      setCampaigns((all) => all.filter((c) => c._id !== deleting._id));
      setSnackbar(`“${deleting.name}” was deleted`);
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

  const rows = useMemo(
    () =>
      (campaigns || []).map((c) => {
        const at = now || new Date();
        const stage = drawStage(c, { now: at });
        return { campaign: c, stage, group: groupOf(c, stage, at), pool: prizeTotals(c.prizeTiers || []).totalValue };
      }),
    [campaigns, now],
  );
  const query = search.trim().toLowerCase();
  const searched = query ? rows.filter((r) => r.campaign.name.toLowerCase().includes(query)) : rows;
  const counts = FILTERS.reduce((acc, f) => ({ ...acc, [f.key]: searched.filter((r) => r.group === f.key).length }), {});
  const allCounts = FILTERS.reduce((acc, f) => ({ ...acc, [f.key]: rows.filter((r) => r.group === f.key).length }), {});
  const tabs = FILTERS.filter((f) => !f.hideEmpty || allCounts[f.key] > 0 || filter === f.key);
  const current = filter || tabs.find((f) => counts[f.key] > 0)?.key || "active";
  const shown = searched.filter((r) => r.group === current);

  const openDraw = useCallback((c) => router.push(`/lucky-draws/${c._id}`), [router]);

  /** Pause or resume entries from the card's menu, keeping the owner on the list. */
  const setEntries = useCallback(async (c, status) => {
    try {
      let paused = null;
      let noEntries = false;
      if (status === "active") {
        const result = await activate({ id: c._id, name: c.name });
        if (!result.started) return;
        paused = result.paused;
        noEntries = result.noEntries;
      } else {
        await api(`/api/lucky-draws/campaigns/${c._id}/status`, { method: "PATCH", body: { status } });
      }
      // Starting one pauses every other active draw.
      setCampaigns((all) => all.map((x) => (x._id === c._id ? { ...x, status } : paused && isActiveDraw(x) ? { ...x, status: "paused" } : x)));
      setSnackbar(status === "paused" ? `Entries paused for “${c.name}”` : `Entries open again for “${c.name}”${paused ? `. “${paused.name}” is paused` : ""}${noEntries ? `. ${NO_ENTRIES_YET}` : ""}`);
    } catch (err) {
      setSnackbar(err.message);
    }
  }, [activate]);

  // The card menu (see LuckyDrawCard): most items open the right place on the draw's page.
  const onAction = useCallback(
    (key, c) => {
      const page = `/lucky-draws/${c._id}`;
      switch (key) {
        case "entries":
          return router.push(`${page}?tab=entries`);
        // Stores can change on a draft; once published they are fixed, so show them on the Stores tab.
        case "stores":
          return router.push(c.status === "draft" ? `${page}/edit` : `${page}?tab=stores`);
        case "extend":
          return router.push(`${page}?extend=1`);
        case "edit":
          return router.push(`${page}/edit`);
        case "pause":
          return setEntries(c, "paused");
        case "resume":
          return setEntries(c, "active");
        case "stats":
          return router.push(`${page}?tab=reports`);
        case "clone":
          return router.push(`/lucky-draws/new?from=${c._id}`);
        case "delete":
          setDeleteError("");
          return setDeleting(c);
        default:
          return router.push(page);
      }
    },
    [router, setEntries],
  );

  const toggleSearch = () => {
    if (searchOpen) {
      setSearch("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      window.requestAnimationFrame(() => searchInput.current?.focus());
    }
  };

  // Staff land here from old links: send them to what they can do at the counter.
  if (notOwner) {
    return (
      <div className={`${styles.container} ${styles.containerCentered}`}>
        <div className={styles.column}>
          <PageHead title="Lucky draws" />
          <div className={styles.rowList}>
            <ActionRow icon={Ticket} label="Redeem a prize" href="/lucky-draws/redeem" />
          </div>
        </div>
      </div>
    );
  }

  const snackbarEl = <Snackbar message={snackbar} onClose={closeSnackbar} />;

  // No lucky draws at all: the onboarding empty state, as on Campaigns.
  if (campaigns && campaigns.length === 0) {
    return (
      <div className={list.container}>
        {draft && <DraftBanner draft={draft} />}
        <FirstTime />
        {snackbarEl}
      </div>
    );
  }

  return (
    <div className={list.container}>
      <div className={list.header}>
        <h1 className={list.title}>Lucky Draw</h1>
        <div className={list.headerActions}>
          <Link href="/lucky-draws/calculator" className={list.iconButton} aria-label="Prize calculator" title="Prize calculator">
            <Calculator size={24} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <span className={list.headerDivider} aria-hidden="true" />
          <button type="button" className={`${list.iconButton} ${searchOpen ? list.iconButtonOn : ""}`} onClick={toggleSearch} aria-label={searchOpen ? "Close search" : "Search lucky draws"} aria-expanded={searchOpen} aria-controls="ld-list-search" title="Search">
            {searchOpen ? <X size={24} strokeWidth={1.75} aria-hidden="true" /> : <Search size={24} strokeWidth={1.75} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {searchOpen && (
        <label className={list.search} id="ld-list-search">
          <Search size={18} aria-hidden="true" />
          <input ref={searchInput} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search lucky draws" aria-label="Search lucky draws" onKeyDown={(e) => e.key === "Escape" && toggleSearch()} />
        </label>
      )}

      <EntriesNotice />
      {draft && <DraftBanner draft={draft} />}

      <div className={`${tabStyles.tabsContainer} ${list.tabs}`} role="tablist" aria-label="Filter lucky draws">
        {tabs.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={current === f.key}
            className={`${tabStyles.tab} ${list.tab} ${current === f.key ? `${tabStyles.active} ${list.tabActive}` : ""}`}
            onClick={() => setFilter(f.key)}
          >
            <span>{f.label}</span>
            {f.alert && counts[f.key] > 0 && <span className={tabStyles.countBadge} aria-label={`${counts[f.key]} closing soon`}>{formatNumber(counts[f.key])}</span>}
          </button>
        ))}
      </div>

      {!campaigns && !error ? (
        <div className={list.grid}>
          <SkeletonCardList count={4} lines={4} footer />
        </div>
      ) : error ? (
        <div className={list.error} role="alert">{error}</div>
      ) : shown.length === 0 ? (
        <div className={list.empty}><p>{query ? "No lucky draws match your search" : `No lucky draws in ${FILTERS.find((f) => f.key === current)?.label || "this tab"}`}</p></div>
      ) : (
        <div className={list.grid}>
          {shown.map(({ campaign, stage, pool }) => (
            <LuckyDrawCard
              key={campaign._id}
              campaign={campaign}
              stage={stage}
              pool={pool}
              now={now || new Date()}
              onOpen={openDraw}
              onAction={onAction}
            />
          ))}
        </div>
      )}

      {switchBox}

      <ConfirmModal
        isOpen={!!deleting && deleting.canDelete}
        title="Delete this lucky draw?"
        confirmLabel="Yes, delete"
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
          router.push(`/lucky-draws/${id}`);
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

      {snackbarEl}
    </div>
  );
}

function DraftBanner({ draft }) {
  return (
    <div className={styles.draftBanner} role="status">
      <span>
        <strong>Unfinished lucky draw{draft.form.name.trim() ? `: ${draft.form.name.trim()}` : ""}</strong>
        <span className={styles.cellSub}>Saved {formatDayTime(draft.savedAt)} · step {draft.step} of {WIZARD_STEP_COUNT}</span>
      </span>
      <Link href="/lucky-draws/new" className={styles.primaryButton}>Continue</Link>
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
