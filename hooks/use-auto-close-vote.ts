"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef } from "react";

import { serverNow, syncServerClock } from "@/lib/showtime/server-clock";
import type { Database } from "@/lib/supabase/database.types";
import { closeExpiredVote, type EventRow } from "@/lib/supabase/event-room";

/**
 * Locks the vote when its clock runs out. Runs on the operator desk and, with a longer grace
 * period, on the projector as a backup. The update only applies to a vote that is still open and
 * past its deadline, so both can run and added time is respected.
 */
export function useAutoCloseVote(
  client: SupabaseClient<Database> | null,
  event: EventRow | null,
  graceMs: number,
  onClosed?: () => void,
) {
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  }, [onClosed]);

  const eventId = event?.id;
  const endsAt = event?.status === "voting_open" ? event.vote_ends_at : null;

  useEffect(() => {
    if (client) void syncServerClock(client);
  }, [client]);

  useEffect(() => {
    if (!client || !eventId || !endsAt) return;
    const deadline = Date.parse(endsAt);
    if (!Number.isFinite(deadline)) return;
    let inFlight = false;
    const tick = async () => {
      if (inFlight || serverNow() < deadline + graceMs) return;
      inFlight = true;
      try {
        await closeExpiredVote(client, eventId, new Date(serverNow()).toISOString());
        onClosedRef.current?.();
      } catch {
        /* retried on the next tick */
      } finally {
        inFlight = false;
      }
    };
    const id = window.setInterval(() => void tick(), 500);
    return () => window.clearInterval(id);
  }, [client, eventId, endsAt, graceMs]);
}
