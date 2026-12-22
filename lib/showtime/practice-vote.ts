"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { withTimeout } from "@/lib/supabase/connectivity";
import type { Database, VoteAb } from "@/lib/supabase/database.types";
import { getSupabaseConfig } from "@/lib/supabase/env";
import { getEventById, updateEvent } from "@/lib/supabase/event-room";

const STEP_MS = 12_000;
const BALLOTS: VoteAb[] = ["B", "A", "B"];

/**
 * Runs a real vote with three pretend phones in a throwaway room, then deletes the room.
 * Throws a plain-language message at the first thing that isn't right.
 */
export async function runPracticeVote(staff: SupabaseClient<Database>): Promise<void> {
  const { url, anonKey } = getSupabaseConfig();
  const code = `CHECK_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const created = await withTimeout(
    staff.rpc("create_show_for_builder", { p_code: code, p_title: "Practice vote" }),
    STEP_MS,
  );
  if (created.error || !created.data) throw new Error("Couldn’t create the practice room. Refresh and enter the passcode.");
  const eventId = created.data;

  const phones = BALLOTS.map((_, i) =>
    createClient<Database>(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: `practice-${code}-${i}` },
    }),
  );

  try {
    const nodeId = (await getEventById(staff, eventId))?.current_node_id;
    if (!nodeId) throw new Error("The practice room has no question.");
    await updateEvent(staff, eventId, { status: "ready" });

    const seats = await Promise.all(
      phones.map(async (phone, i) => {
        const signedIn = await withTimeout(phone.auth.signInAnonymously(), STEP_MS);
        if (signedIn.error) throw new Error("Phones can’t sign in. Check the anonymous sign-in limit in Supabase.");
        const seat = `practice-${i}-${crypto.randomUUID()}`;
        const { error } = await phone
          .from("audience_members")
          .insert({ event_id: eventId, session_id: seat, display_name: `Practice ${i + 1}` });
        if (error) throw new Error("Phones can’t join the room.");
        return seat;
      }),
    );

    let heard: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
      heard = resolve;
    });
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        phones[0]!
          .channel(`practice-${eventId}`)
          .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
            (payload) => {
              if ((payload.new as { status?: string }).status === "voting_open") heard();
            },
          )
          .subscribe((status) => {
            if (status === "SUBSCRIBED") resolve();
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error("closed"));
          });
      }),
      STEP_MS,
    ).catch(() => {
      throw new Error("Phones can’t get live updates.");
    });
    // The database side of a new subscription takes a moment after it reports ready.
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    await updateEvent(staff, eventId, { status: "voting_open" });
    await withTimeout(opened, STEP_MS).catch(() => {
      throw new Error("Phones weren’t told the vote had opened.");
    });

    const vote = (i: number, choice: VoteAb) =>
      phones[i]!
        .from("votes")
        .insert({ event_id: eventId, node_id: nodeId, session_id: seats[i]!, ballot_option: choice });
    const cast = await Promise.all(BALLOTS.map((choice, i) => vote(i, choice)));
    if (cast.some((r) => r.error)) throw new Error("A phone’s vote didn’t go through.");
    if (!(await vote(1, "A")).error) throw new Error("One phone was able to vote twice.");

    await updateEvent(staff, eventId, { status: "voting_closed" });
    const revealed = await staff.rpc("reveal_vote_winner", { p_event_id: eventId });
    const result = await getEventById(staff, eventId);
    if (revealed.data !== "vote" || result?.winner !== "B") throw new Error("The winner didn’t match the votes.");
  } finally {
    await Promise.allSettled(phones.map((p) => p.removeAllChannels()));
    await staff.from("events").delete().eq("id", eventId);
  }
}
