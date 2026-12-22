import type { ShowtimeEventStatus, VoteAb, WinnerSource } from "@/lib/supabase/database.types";

export type AutopilotStep = { delayMs: number; label: string };

/** How long "Voting is closed" stays up. A tie holds longer, so the operator can choose instead. */
export const CLOSED_HOLD_MS = 3_000;
export const TIE_HOLD_MS = 6_000;
/** How long the winner stays up. A coin flip needs time to land first. */
export const REVEAL_HOLD_MS = 7_000;
export const COIN_REVEAL_HOLD_MS = 11_000;
/** How long the coin spins before it shows a side. */
export const COIN_FLIP_MS = 3_400;

/**
 * What autopilot does next, and how long it holds the current slide first.
 * Returns null where it waits: before the show starts, during a reel or a vote (the reel's end and
 * the vote clock move those on), when paused, and after the show. It never resets a finished show.
 */
export function autopilotStep(input: {
  status: ShowtimeEventStatus;
  winner: VoteAb | null;
  winnerSource?: WinnerSource | null;
  /** Equal votes on both sides, including none at all. */
  tied?: boolean;
  /** The desk's main action is blocked, e.g. a beat with no question or an unlinked branch. */
  blocked: boolean;
}): AutopilotStep | null {
  if (input.blocked) return null;
  switch (input.status) {
    case "video_ended":
      return { delayMs: 0, label: "Opening the vote" };
    case "voting_closed":
      return input.tied && !input.winner
        ? { delayMs: TIE_HOLD_MS, label: "It’s a tie. Flipping a coin" }
        : { delayMs: CLOSED_HOLD_MS, label: "Revealing the winner" };
    case "winner_revealed":
      return input.winner
        ? {
            delayMs: input.winnerSource === "coin" ? COIN_REVEAL_HOLD_MS : REVEAL_HOLD_MS,
            label: "Playing the next clip",
          }
        : null;
    default:
      return null;
  }
}
