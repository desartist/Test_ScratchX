"use client";

import React from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Plus, Ticket } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import { api, pluralEntries } from "@/lib/luckyDraw/clientApi";
import { formatDayTime } from "@/lib/luckyDraw/display";
import { FailedScreen, LoadingScreen, NoticeScreen, Problem, Screen, USAGE_PATH } from "./AddonScreens";
import s from "./addon.module.css";
import u from "./usage.module.css";

/** One line: entries added, or the customer entry that used one. */
export function HistoryLine({ item, drawPath = "/lucky-draws" }) {
  const added = item.change > 0;
  const { entry } = item;
  return (
    <li className={u.line}>
      <span className={`${u.lineIcon} ${added ? u.lineAdded : ""}`}>{added ? <Plus size={19} aria-hidden="true" /> : <Ticket size={19} aria-hidden="true" />}</span>
      <div>
        <strong>{added ? `${pluralEntries(item.change)} added` : entry ? entry.customerName : "Customer entry"}</strong>
        {entry && <span>{[entry.code, entry.storeName].filter(Boolean).join(" · ")}</span>}
        {entry?.drawId && <span><Link href={`${drawPath}/${entry.drawId}`}>{entry.drawName}</Link></span>}
        <span>{formatDayTime(item.at)}</span>
      </div>
      <div className={u.change}><strong>{added ? `+${item.change}` : `−${Math.abs(item.change)}`}</strong><span>{item.kind === "paid" ? "Paid" : "Free"}</span></div>
    </li>
  );
}

/** Every change to the business's Lucky Draw entries, newest first. */
export default function HistoryPage() {
  const { account } = useAuthContext();
  const accountId = account?.id || account?._id;
  const { data, error, refetch, isFetching, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["lucky-draw-addon-history", accountId],
    queryFn: ({ pageParam }) => api(`/api/lucky-draws/addon/history${pageParam ? `?after=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: null,
    getNextPageParam: (page) => page.next,
    enabled: !!accountId,
    staleTime: 0,
  });
  if (!data) {
    if (error?.status === 403) return <NoticeScreen state="not_owner" />;
    return error ? <FailedScreen message={error.message} onRetry={() => refetch()} busy={isFetching} /> : <LoadingScreen />;
  }
  const items = data.pages.flatMap((page) => page.items);
  return (
    <Screen title="Entry history" back={{ href: USAGE_PATH, label: "Back to Plan & Usage" }}>
      {items.length ? <ul className={u.lines}>{items.map((item) => <HistoryLine key={item.id} item={item} />)}</ul> : <p className={u.empty}>Nothing here yet.</p>}
      <Problem message={error?.message} />
      {hasNextPage && <button type="button" className={s.secondary} onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>{isFetchingNextPage ? "Loading…" : "Show more"}</button>}
    </Screen>
  );
}
