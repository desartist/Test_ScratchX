"use client";

import React, { useCallback, useRef, useState } from "react";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import { api } from "@/lib/luckyDraw/clientApi";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";

/**
 * Starting or resuming a Lucky Draw, for every screen that can. Only one can be active at a time, so
 * when another one is, a box asks to pause it and start this one instead.
 *
 *   const { activate, switchBox } = useActivateDraw();
 *   const { started, paused } = await activate({ id, name });   // and render {switchBox}
 *
 * `started` is false when the owner chose Cancel (nothing changed); `paused` is the draw that made
 * way ({ id, name }), or null. `noEntries` is true when it started with no add-on entries left (say
 * NO_ENTRIES_YET). Any other problem is thrown, as api() does.
 */
export default function useActivateDraw() {
  // { draw, active: { id, name, more }, resolve } while the box is open.
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);

  const activate = useCallback(async (draw) => {
    try {
      const { noEntries = false } = await start(draw.id);
      return { started: true, paused: null, noEntries };
    } catch (err) {
      const active = err.code === "ANOTHER_DRAW_ACTIVE" ? err.details?.activeDraw : null;
      if (!active) throw err;
      setError("");
      return new Promise((resolve) => setAsking({ draw, active, resolve }));
    }
  }, []);

  const close = (result) => {
    asking.resolve(result);
    setAsking(null);
  };

  async function confirm() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const { noEntries = false } = await start(asking.draw.id, { pauseCurrent: true });
      close({ started: true, paused: asking.active, noEntries });
    } catch (err) {
      setError(err.message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const more = asking?.active.more || 0;
  const them = more ? "them" : "it";
  const switchBox = (
    <ConfirmModal
      isOpen={!!asking}
      title="Only one Lucky Draw can be active"
      confirmLabel={`Pause ${them} and start this one`}
      busyLabel="Starting…"
      busy={busy}
      error={error}
      onConfirm={confirm}
      onClose={() => close({ started: false, paused: null, active: asking.active })}
    >
      {asking && (
        <p className={styles.muted} style={{ margin: 0 }}>
          <strong>{asking.active.name}</strong>{more ? ` and ${more} more are` : " is"} active now. Pause {them} to start <strong>{asking.draw.name}</strong>?
          {" "}Customers can&rsquo;t enter {more ? "paused draws" : "a paused draw"}, but all entries are kept and you can still draw the winners.
        </p>
      )}
    </ConfirmModal>
  );

  return { activate, switchBox };
}

const start = (id, extra = {}) => api(`/api/lucky-draws/campaigns/${id}/status`, { method: "PATCH", body: { status: "active", ...extra } });

/** What to tell the owner when a draw started with nothing left for customers to use. */
export const NO_ENTRIES_YET = "You have no entries left, so customers can’t enter yet.";

/** What to tell the owner when a new draw was saved but not started, because they pressed Cancel. */
export const keptAsDraft = (active) => `“${active.name}” is still active, and only one Lucky Draw can be active at a time. Publish this one when you are ready to pause it.`;
