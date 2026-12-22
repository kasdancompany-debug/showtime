import type { ShowtimeEventStatus, VoteAb } from "@/lib/supabase/database.types";

export type AutopilotStep = { delayMs: number; label: string };

/**
 * What autopilot does next, and how long it holds the current slide first.
 * Returns null where it waits: before the show starts, during a reel or a vote (the reel's end and
 * the vote clock move those on), when paused, and after the show. It never resets a finished show.
 */
export function autopilotStep(input: {
  status: ShowtimeEventStatus;
  winner: VoteAb | null;
  /** The desk's main action is blocked, e.g. a beat with no question or an unlinked branch. */
  blocked: boolean;
}): AutopilotStep | null {
  if (input.blocked) return null;
  switch (input.status) {
    case "video_ended":
      return { delayMs: 4_000, label: "Opening the vote" };
    case "voting_closed":
      return { delayMs: 3_000, label: "Revealing the winner" };
    case "winner_revealed":
      return input.winner ? { delayMs: 7_000, label: "Playing the next clip" } : null;
    default:
      return null;
  }
}
