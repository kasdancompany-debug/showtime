"use client";

import { useEffect } from "react";

const KEY = "showtime:crashes";

/** Waits longer each time a page keeps crashing, so it can't spin. */
function nextDelay(): number {
  let count = 0;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as { count: number; at: number } | null;
    if (saved && Date.now() - saved.at < 60_000) count = saved.count;
    window.sessionStorage.setItem(KEY, JSON.stringify({ count: count + 1, at: Date.now() }));
  } catch {
    /* private browsing */
  }
  return Math.min(15_000, 1_000 * 2 ** count);
}

/** Reloads a crashed page. With no connection a reload would lose the page, so it redraws in place. */
export function useCrashRecovery(redraw?: () => void) {
  useEffect(() => {
    let done = false;
    const timer = window.setTimeout(async () => {
      const reachable = await fetch(window.location.href, { method: "HEAD", cache: "no-store" })
        .then((r) => r.ok)
        .catch(() => false);
      if (done) return;
      if (reachable || !redraw) window.location.reload();
      else redraw();
    }, nextDelay());
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [redraw]);
}
