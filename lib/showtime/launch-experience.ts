import type { SupabaseClient } from "@supabase/supabase-js";

import { armShowRoomAtOpening } from "@/lib/showtime/arm-show-room";
import { copyPreshowToRoom } from "@/lib/showtime/preshow-steps";
import { generateRoomCode } from "@/lib/showtime/generate-room-code";
import {
  resolveExperienceBranchNodes,
  resolveExperienceVideoLibrary,
} from "@/lib/supabase/experience-builder-snapshot";
import type { Database } from "@/lib/supabase/database.types";
import { ensureEventForRoom } from "@/lib/showtime/ensure-event-for-room";
import {
  getExperienceFull,
  getLiveRoomByCode,
  type ExperienceRow,
  type LiveRoomRow,
} from "@/lib/supabase/experiences";
import { getEventByCode, listStoryNodesForEvent, updateEvent, type EventRow } from "@/lib/supabase/event-room";
import { replaceStoryNodesForEvent } from "@/lib/supabase/story-admin";

export type LaunchExperienceResult = {
  roomCode: string;
  event: EventRow;
  experience: ExperienceRow;
  liveRoom: LiveRoomRow;
  hasOpeningVideo: boolean;
};

/** Prefer the operator’s room code; only auto-generate when none was provided. */
async function resolveLaunchRoomCode(client: SupabaseClient<Database>, preferred?: string): Promise<string> {
  const first = preferred?.trim().toUpperCase();
  if (first && first.length >= 3) return first;

  for (let attempt = 0; attempt < 40; attempt++) {
    const code = generateRoomCode(6);
    const taken = await getLiveRoomByCode(client, code);
    const eventTaken = await getEventByCode(client, code);
    if (!taken && !eventTaken) return code;
  }
  throw new Error("Could not generate a unique room code. Try again.");
}

async function upsertLiveRoom(
  client: SupabaseClient<Database>,
  roomCode: string,
  experienceId: string,
  eventId: string,
): Promise<LiveRoomRow> {
  const existing = await getLiveRoomByCode(client, roomCode);
  if (existing) {
    const { data, error } = await client
      .from("live_rooms")
      .update({
        experience_id: experienceId,
        event_id: eventId,
        status: "lobby",
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error) throw error;
    if (!data) throw new Error("Live room could not be updated.");
    return data;
  }

  const { data, error } = await client
    .from("live_rooms")
    .insert({
      room_code: roomCode,
      experience_id: experienceId,
      event_id: eventId,
      status: "lobby",
    })
    .select("*")
    .single();
  if (error) throw error;
  if (!data) throw new Error("Live room row was not created.");
  return data;
}

/**
 * Materialize an experience into a live room (`events` + `story_nodes` + `live_rooms`).
 */
export async function launchExperienceToLiveRoom(
  client: SupabaseClient<Database>,
  experienceId: string,
  options?: { roomCode?: string },
): Promise<LaunchExperienceResult> {
  const full = await getExperienceFull(client, experienceId);
  if (!full) throw new Error("Experience not found.");
  if (full.status === "archived") {
    throw new Error("Archived experiences cannot be launched. Set status to draft or ready first.");
  }

  const nodes = resolveExperienceBranchNodes(full, {
    scenes: full.scenes,
    voteMoments: full.voteMoments,
  });
  if (nodes.length === 0) {
    throw new Error("Add at least one beat in the show builder before launching.");
  }

  const videoLibrary = resolveExperienceVideoLibrary(full, nodes);
  const roomCode = await resolveLaunchRoomCode(client, options?.roomCode);
  const title = full.title.trim() || `Experience ${roomCode}`;

  const event = await ensureEventForRoom(client, roomCode, title);

  await replaceStoryNodesForEvent(client, event.id, nodes, { videoLibrary });
  await updateEvent(client, event.id, {
    title,
    experience_id: full.id,
    screen_idle_poster_url: full.poster_url,
  });
  await copyPreshowToRoom(client, event.id, full.preshow);

  const storyNodes = await listStoryNodesForEvent(client, event.id);
  const armed = await armShowRoomAtOpening(client, event.id, storyNodes);

  const liveRoom = await upsertLiveRoom(client, roomCode, full.id, armed.event.id);

  return {
    roomCode,
    event: armed.event,
    experience: full,
    liveRoom,
    hasOpeningVideo: armed.hasOpeningVideo,
  };
}
