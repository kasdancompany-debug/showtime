import type { SupabaseClient } from "@supabase/supabase-js";

import { serverNow, syncServerClock } from "@/lib/showtime/server-clock";
import { normalizeVoteSeconds, voteDeadline } from "@/lib/showtime/vote-timer";
import { hasStoryVideoUrl } from "@/lib/showtime/video-url";
import type { Database } from "@/lib/supabase/database.types";
import { updateEventFrom, type EventRow, type StoryNodeRow } from "@/lib/supabase/event-room";
import { withPlaybackCommand } from "@/lib/supabase/playback-command";

type Client = SupabaseClient<Database>;

export function winningNextNode(event: EventRow, nodes: StoryNodeRow[]): StoryNodeRow | null {
  const node = nodes.find((n) => n.id === event.current_node_id);
  if (!node || !event.winner) return null;
  const key = (event.winner === "A" ? node.option_a_next_node_key : node.option_b_next_node_key)?.trim();
  return (key && nodes.find((n) => n.node_key === key)) || null;
}

export async function endShow(client: Client, event: EventRow): Promise<void> {
  await updateEventFrom(client, event, {
    status: "ended",
    winner: null,
    vote_ends_at: null,
    ...withPlaybackCommand("load", { playback_position_seconds: 0 }),
  });
}

export async function openVote(client: Client, event: EventRow, node: StoryNodeRow | null | undefined): Promise<void> {
  await syncServerClock(client);
  await updateEventFrom(client, event, {
    status: "voting_open",
    vote_ends_at: voteDeadline(serverNow(), normalizeVoteSeconds(node?.vote_duration_seconds)),
  });
}

/** The database counts the ballots. A tie or an empty ballot is settled by a coin. */
export async function revealWinner(client: Client, event: EventRow): Promise<void> {
  const { error } = await client.rpc("reveal_vote_winner", { p_event_id: event.id });
  if (error) throw error;
}

export async function playWinningClip(client: Client, event: EventRow, nodes: StoryNodeRow[]): Promise<void> {
  const next = winningNextNode(event, nodes);
  if (!next) throw new Error("The winning choice does not point to a next beat.");
  const playable = hasStoryVideoUrl(next.video_url);
  await updateEventFrom(client, event, {
    current_node_id: next.id,
    winner: null,
    winner_source: null,
    vote_ends_at: null,
    status: playable ? "playing" : "ready",
    ...withPlaybackCommand(playable ? "play" : "load", { playback_position_seconds: 0 }),
  });
}

/** The step autopilot would take from here. Used by the projector when the desk has gone quiet. */
export async function runAutopilotStep(client: Client, event: EventRow, nodes: StoryNodeRow[]): Promise<void> {
  if (event.status === "video_ended") {
    const node = nodes.find((n) => n.id === event.current_node_id);
    if (node?.is_ending) await endShow(client, event);
    else await openVote(client, event, node);
  } else if (event.status === "voting_closed") {
    await revealWinner(client, event);
  } else if (event.status === "winner_revealed") {
    await playWinningClip(client, event, nodes);
  }
}
