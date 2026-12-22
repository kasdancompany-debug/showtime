import { COIN_REVEAL_HOLD_MS, REVEAL_HOLD_MS, CLOSED_HOLD_MS } from "@/lib/showtime/autopilot";
import type { VoteAb, WinnerSource } from "@/lib/supabase/database.types";

/** With no phones to count, the room raises hands. Someone has this long to press A or B. */
export const HANDS_HOLD_MS = 10_000;

export type OfflineBeat = {
  id: string;
  node_key: string;
  is_ending: boolean;
  question: string | null;
  option_a_next_node_key: string | null;
  option_b_next_node_key: string | null;
  vote_duration_seconds: number;
};

/** The projector's own copy of the show, used only while the internet is down. */
export type OfflineShow = {
  status: "playing" | "voting_open" | "voting_closed" | "winner_revealed" | "ended";
  beatId: string;
  /** Changes with every clip, so the player knows to start it. */
  commandId: string;
  /** When this step began. */
  since: number;
  voteEndsAt: number | null;
  winner: VoteAb | null;
  winnerSource: WinnerSource | null;
  /** Votes counted before the connection dropped, when that is enough to decide. */
  counted: VoteAb | null;
};

type Deps = { now: number; newId: () => string; random: () => number };

function step(show: OfflineShow, patch: Partial<OfflineShow>, now: number): OfflineShow {
  return { ...show, ...patch, since: now };
}

export function offlineClipEnded(show: OfflineShow, beats: OfflineBeat[], now: number): OfflineShow {
  const beat = beats.find((b) => b.id === show.beatId);
  if (!beat || beat.is_ending || !beat.question?.trim()) return step(show, { status: "ended" }, now);
  return step(
    show,
    { status: "voting_open", voteEndsAt: now + beat.vote_duration_seconds * 1000, winner: null, winnerSource: null, counted: null },
    now,
  );
}

export function offlinePick(show: OfflineShow, choice: VoteAb, now: number): OfflineShow {
  if (show.status !== "voting_open" && show.status !== "voting_closed") return show;
  return step(show, { status: "winner_revealed", winner: choice, winnerSource: "operator", voteEndsAt: null }, now);
}

/** Moves the show on when the current step has had its time. Returns the same object if not. */
export function offlineTick(show: OfflineShow, beats: OfflineBeat[], { now, newId, random }: Deps): OfflineShow {
  const elapsed = now - show.since;
  if (show.status === "voting_open") {
    return show.voteEndsAt !== null && now >= show.voteEndsAt
      ? step(show, { status: "voting_closed", voteEndsAt: null }, now)
      : show;
  }
  if (show.status === "voting_closed") {
    if (show.counted) {
      return elapsed >= CLOSED_HOLD_MS
        ? step(show, { status: "winner_revealed", winner: show.counted, winnerSource: "vote" }, now)
        : show;
    }
    return elapsed >= HANDS_HOLD_MS
      ? step(show, { status: "winner_revealed", winner: random() < 0.5 ? "A" : "B", winnerSource: "coin" }, now)
      : show;
  }
  if (show.status === "winner_revealed") {
    if (elapsed < (show.winnerSource === "coin" ? COIN_REVEAL_HOLD_MS : REVEAL_HOLD_MS)) return show;
    const beat = beats.find((b) => b.id === show.beatId);
    const key = show.winner === "B" ? beat?.option_b_next_node_key : beat?.option_a_next_node_key;
    const next = beats.find((b) => b.node_key === key?.trim());
    if (!next) return step(show, { status: "ended" }, now);
    return step(
      show,
      { status: "playing", beatId: next.id, commandId: newId(), winner: null, winnerSource: null, counted: null },
      now,
    );
  }
  return show;
}
