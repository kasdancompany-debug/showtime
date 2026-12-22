"use client";

const KEY = "showtime:clip-position";
const MAX_AGE_MS = 30 * 60 * 1000;

type Saved = { commandId: string; beatId: string; seconds: number; at: number };

export function saveClipPosition(commandId: string, beatId: string, seconds: number): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ commandId, beatId, seconds, at: Date.now() } satisfies Saved));
  } catch {
    /* ignore */
  }
}

/** Where this clip had got to before the page reloaded, or null if it should start from the top. */
export function readClipPosition(match: { commandId?: string; beatId: string }): number | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Saved | null;
    if (!saved || saved.beatId !== match.beatId || Date.now() - saved.at > MAX_AGE_MS) return null;
    if (match.commandId && saved.commandId !== match.commandId) return null;
    return saved.seconds > 1 ? saved.seconds : null;
  } catch {
    return null;
  }
}
