/** What the big screen does about a clip that should be playing but isn't moving. */
export type WatchState = { time: number; since: number; tries: number; movingSince: number | null };

export type WatchInput = {
  now: number;
  time: number;
  /** The browser reported a playback error. */
  failed: boolean;
  /** Paused although enough of the clip is loaded, e.g. a media key or an unplugged sound device. */
  halted: boolean;
  /** Autopilot is on, so the show may move past a clip that can't be played. */
  maySkip: boolean;
};

export type WatchAction = "none" | "recovered" | "resume" | "reload" | "other_source" | "skip";

const QUICK_MS = 3_000;
/** A slow connection gets longer before the clip is reopened. */
const BUFFERING_MS = 12_000;
const STEADY_MS = 5_000;

export function startWatch(now: number): WatchState {
  return { time: -1, since: now, tries: 0, movingSince: null };
}

export function watchClip(state: WatchState, input: WatchInput): { state: WatchState; action: WatchAction } {
  const { now } = input;
  if (!input.failed && !input.halted && input.time !== state.time) {
    const movingSince = state.movingSince ?? now;
    const recovered = state.tries > 0 && now - movingSince >= STEADY_MS;
    return {
      state: { time: input.time, since: now, tries: recovered ? 0 : state.tries, movingSince },
      action: recovered ? "recovered" : "none",
    };
  }
  if (now - state.since < (input.failed || input.halted ? QUICK_MS : BUFFERING_MS)) return { state, action: "none" };
  const tries = state.tries + 1;
  const next = { ...state, since: now, tries, movingSince: null };
  if (input.halted && !input.failed && tries <= 2) return { state: next, action: "resume" };
  if (tries <= 2) return { state: next, action: "reload" };
  if (tries <= 4) return { state: next, action: "other_source" };
  return input.maySkip ? { state: next, action: "skip" } : { state: { ...next, tries: 0 }, action: "reload" };
}
