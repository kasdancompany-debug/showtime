import type { Json, PreshowStage } from "@/lib/supabase/database.types";
import type { EventRow } from "@/lib/supabase/event-room";

export const PRESHOW_KINDS = {
  behind_the_scenes: "Behind the scenes",
  interview: "Interview",
  ad: "Local ad",
  promo: "Promo",
} as const;
export type PreshowKind = keyof typeof PRESHOW_KINDS;

export type PreshowClip = {
  id: string;
  label: string;
  kind: PreshowKind;
  url: string;
  durationSec: number | null;
};

export type Preshow = {
  /** Plays once, in order. */
  clips: PreshowClip[];
  /** Loops after the last clip, and whenever the desk holds, until the film is engaged. */
  filler: PreshowClip | null;
  /** Plays after Engage, straight into the first scene: Feature Presentation, production logos. */
  opening: PreshowClip[];
  /** Ten-second film-leader countdown before the opening clips. */
  countdown: boolean;
  /** "18:45", local time. Empty means it only starts by button. */
  startTime: string;
  /** "19:00", local time. What the big screen counts down to. */
  showTime: string;
  /** Follows the number of phones in the room, e.g. "ghosts have arrived". */
  crowdLine: string;
};

export const COUNTDOWN_SECONDS = 10;
/** Late by more than this, a scheduled start waits for the button instead. */
const AUTO_START_WINDOW_MS = 15 * 60_000;

export function emptyPreshow(): Preshow {
  return {
    clips: [],
    filler: null,
    opening: [],
    countdown: true,
    startTime: "18:45",
    showTime: "19:00",
    crowdLine: "guests have arrived",
  };
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function parseClip(raw: unknown): PreshowClip | null {
  if (!isRecord(raw) || typeof raw.url !== "string" || !raw.url.trim()) return null;
  const kind = typeof raw.kind === "string" && Object.hasOwn(PRESHOW_KINDS, raw.kind) ? (raw.kind as PreshowKind) : "promo";
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : raw.url,
    label: typeof raw.label === "string" && raw.label.trim() ? raw.label : "Untitled clip",
    kind,
    url: raw.url.trim(),
    durationSec: typeof raw.durationSec === "number" && raw.durationSec > 0 ? raw.durationSec : null,
  };
}

const parseClips = (raw: unknown) =>
  Array.isArray(raw) ? raw.map(parseClip).filter((c): c is PreshowClip => c !== null) : [];

/** Local time of day as minutes, or null when it isn't one. */
export function parseTimeOfDay(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) < 24 && Number(m[2]) < 60 ? minutes : null;
}

export function parsePreshow(raw: unknown): Preshow {
  const base = emptyPreshow();
  if (!isRecord(raw)) return base;
  const time = (value: unknown, fallback: string) =>
    typeof value === "string" ? (parseTimeOfDay(value) === null ? "" : value) : fallback;
  return {
    clips: parseClips(raw.clips),
    filler: parseClip(raw.filler),
    opening: parseClips(raw.opening),
    countdown: raw.countdown !== false,
    startTime: time(raw.startTime, base.startTime),
    showTime: time(raw.showTime, base.showTime),
    crowdLine: typeof raw.crowdLine === "string" ? raw.crowdLine : base.crowdLine,
  };
}

export function toPreshowJson(preshow: Preshow): Json {
  return JSON.parse(JSON.stringify(preshow)) as Json;
}

export function hasPlaylist(p: Preshow): boolean {
  return p.clips.length > 0 || p.filler !== null;
}

/** Whether the room uses any of this. Without it, the show runs exactly as it did before. */
export function hasPreshow(p: Preshow): boolean {
  return hasPlaylist(p) || p.opening.length > 0;
}

export function preshowClips(p: Preshow): PreshowClip[] {
  return [...p.opening, ...p.clips, ...(p.filler ? [p.filler] : [])];
}

/** Total length, and whether every clip's length is known. */
export function totalSeconds(clips: PreshowClip[]): { seconds: number; exact: boolean } {
  return {
    seconds: clips.reduce((sum, c) => sum + (c.durationSec ?? 0), 0),
    exact: clips.every((c) => c.durationSec !== null),
  };
}

export function formatLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function formatTimeOfDay(value: string): string {
  const minutes = parseTimeOfDay(value);
  if (minutes === null) return "";
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** Milliseconds until that time today. Negative once it has passed. */
export function msUntil(value: string, now: Date): number | null {
  const minutes = parseTimeOfDay(value);
  if (minutes === null) return null;
  const at = new Date(now);
  at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return at.getTime() - now.getTime();
}

export function autoStartDue(startTime: string, now: Date): boolean {
  const left = msUntil(startTime, now);
  return left !== null && left <= 0 && left > -AUTO_START_WINDOW_MS;
}

type PreshowEvent = Pick<EventRow, "status"> & Partial<EventRow>;

/** Where the room is before the film. "off" also covers a database without the pre-show columns. */
export function preshowStage(event: PreshowEvent | null | undefined): PreshowStage {
  return event?.status === "ready" ? (event.preshow_stage ?? "off") : "off";
}

type PreshowReset = Partial<Pick<EventRow, "preshow_stage" | "preshow_held">>;

/** Goes with every write that starts the film, so the pre-show can't come back mid-show. */
export function preshowOff(event: Partial<EventRow>): PreshowReset {
  return event.preshow_stage === undefined ? {} : { preshow_stage: "off", preshow_held: false };
}

/** Back to the lobby for a new night, with the scheduled start switched on again. */
export function preshowReset(event: Partial<EventRow>): PreshowReset & Partial<Pick<EventRow, "preshow_auto">> {
  return event.preshow_stage === undefined ? {} : { ...preshowOff(event), preshow_auto: true };
}

/** The pre-show line in "Ready for tonight?". Null when the show doesn't use one. */
export function checkPreshow(p: Preshow, auto: boolean): { level: "ok" | "warn"; detail: string } | null {
  if (!hasPreshow(p)) return null;
  const { seconds, exact } = totalSeconds(p.clips);
  const playlist = hasPlaylist(p)
    ? `${p.clips.length} ${p.clips.length === 1 ? "clip" : "clips"}, ${exact ? "" : "at least "}${formatLength(seconds)}.`
    : "No playlist, only the opening.";
  if (hasPlaylist(p) && !p.filler) {
    return { level: "warn", detail: `${playlist} There’s no filler loop, so a title card shows if dinner runs late.` };
  }
  const start = !hasPlaylist(p)
    ? ""
    : auto && p.startTime
      ? ` Starts by itself at ${formatTimeOfDay(p.startTime)}.`
      : " Starts when you press the button.";
  const film = p.opening.length ? "" : " There are no opening clips, so Engage goes straight to the film.";
  return { level: "ok", detail: `${playlist}${start}${film}` };
}
