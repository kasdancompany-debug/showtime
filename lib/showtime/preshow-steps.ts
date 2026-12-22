import type { SupabaseClient } from "@supabase/supabase-js";

import { preshowOff, toPreshowJson, type Preshow } from "@/lib/showtime/preshow";
import type { Database, PreshowStage } from "@/lib/supabase/database.types";
import type { EventRow } from "@/lib/supabase/event-room";
import { withPlaybackCommand } from "@/lib/supabase/playback-command";

type Client = SupabaseClient<Database>;
type EventPatch = Database["public"]["Tables"]["events"]["Update"];

/**
 * Changes the room only while it is still before the film and in one of the expected stages, so a
 * late or repeated press can't restart anything. Returns false if the room had already moved on.
 */
export async function movePreshow(client: Client, eventId: string, from: PreshowStage[], patch: EventPatch): Promise<boolean> {
  const { data, error } = await client
    .from("events")
    .update(patch)
    .eq("id", eventId)
    .eq("status", "ready")
    .in("preshow_stage", from)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

export function startPreshowPatch(): Pick<EventRow, "preshow_stage" | "preshow_run_id" | "preshow_held" | "preshow_skips"> {
  return { preshow_stage: "running", preshow_run_id: crypto.randomUUID(), preshow_held: false, preshow_skips: 0 };
}

export function engagePatch(event: Pick<EventRow, "preshow_run_id">) {
  return {
    preshow_stage: "opening" as const,
    preshow_held: false,
    preshow_run_id: event.preshow_run_id ?? crypto.randomUUID(),
  };
}

export function startFilmPatch(event: Partial<EventRow>) {
  return {
    status: "playing" as const,
    ...preshowOff(event),
    ...withPlaybackCommand("play", { playback_position_seconds: 0 }),
  };
}

export function isMissingPreshowColumn(e: unknown): boolean {
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  return (code === "42703" || code === "PGRST204") && /preshow/.test(message ?? "");
}

/** Saves with the show, and updates any room made from it that is still in the lobby. */
export async function savePreshow(
  client: Client,
  target: { experienceId?: string | null; eventId?: string | null },
  preshow: Preshow,
): Promise<void> {
  const json = toPreshowJson(preshow);
  if (target.experienceId) {
    const { data, error } = await client
      .from("experiences")
      .update({ preshow: json })
      .eq("id", target.experienceId)
      .select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("This computer needs the passcode before it can save.");
  }
  const waiting = client.from("events").update({ preshow: json }).in("status", ["setup", "ready"]).eq("preshow_stage", "off");
  const { error } = target.experienceId
    ? await waiting.eq("experience_id", target.experienceId)
    : await waiting.eq("id", target.eventId ?? "");
  if (error) throw error;
}

/** Puts the show's pre-show in the room. Older databases without the column launch as before. */
export async function copyPreshowToRoom(client: Client, eventId: string, preshow: EventRow["preshow"] | undefined): Promise<void> {
  if (preshow === undefined) return;
  const { error } = await client.from("events").update({ preshow }).eq("id", eventId);
  if (error) throw error;
}
