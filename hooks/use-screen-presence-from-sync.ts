"use client";

import { useEffect, useMemo, useState } from "react";

import { subscribeEventSync } from "@/lib/realtime/event-sync";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type ScreenHealth = {
  reelsReady: number;
  reelsTotal: number;
  staff: boolean;
  sound: boolean;
  fullscreen: boolean;
  /** Picture trouble on the big screen, in plain words. */
  fault: string | null;
  /** Pre-show or opening clip on the big screen right now. */
  nowPlaying: string | null;
};

const STALE_MS = 12_000;

/**
 * /host: listens for projector heartbeats on the shared event sync channel.
 */
export function useScreenPresenceFromSync(eventId: string | undefined) {
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number | null>(null);
  const [health, setHealth] = useState<ScreenHealth | null>(null);

  useEffect(() => {
    if (!eventId) return;

    return subscribeEventSync(client, eventId, (payload) => {
      if (payload.type === "surface_heartbeat" && payload.surface === "screen") {
        // Arrival time, because two computers' clocks can disagree.
        setLastHeartbeatAt(Date.now());
        setHealth({
          reelsReady: payload.reelsReady ?? 0,
          reelsTotal: payload.reelsTotal ?? 0,
          staff: payload.staff === true,
          sound: payload.sound === true,
          fullscreen: payload.fullscreen === true,
          fault: payload.fault ?? null,
          nowPlaying: payload.nowPlaying ?? null,
        });
      }
    });
  }, [client, eventId]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, []);

  const screenLikelyConnected =
    lastHeartbeatAt !== null && now - lastHeartbeatAt < STALE_MS;

  return { lastHeartbeatAt, screenLikelyConnected, screenHealth: screenLikelyConnected ? health : null };
}
