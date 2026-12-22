"use client";

const KEY = "showtime:preshow-position";

/** Which clip the big screen is on. Steps before 0 in the opening are the hush and the countdown. */
export type PreshowPosition = { stage: "running" | "opening"; index: number; seconds: number };

export function savePreshowPosition(runId: string, position: PreshowPosition): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ runId, ...position }));
  } catch {
    /* ignore */
  }
}

/** Where this run had got to before the page reloaded. */
export function readPreshowPosition(runId: string, stage: PreshowPosition["stage"]): PreshowPosition | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as (PreshowPosition & { runId: string }) | null;
    if (!saved || saved.runId !== runId || saved.stage !== stage || !Number.isInteger(saved.index)) return null;
    return { stage, index: saved.index, seconds: saved.seconds > 1 ? saved.seconds : 0 };
  } catch {
    return null;
  }
}
