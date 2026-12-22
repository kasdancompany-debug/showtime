"use client";

import { useEffect, useMemo, useRef } from "react";

import { broadcastEventSync } from "@/lib/realtime/event-sync";
import { isProjectorFullscreenActive } from "@/lib/showtime/projector-fullscreen";
import { getProjectorFault, getProjectorNowPlaying, isProjectorSoundOn } from "@/lib/showtime/projector-playback";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const HEARTBEAT_MS = 4000;

/**
 * /screen only: announces presence on the event channel so /host can warn if no projector tab is open.
 * Uses Supabase broadcast when configured; otherwise BroadcastChannel (same origin tabs).
 */
export function useScreenSurfaceHeartbeat(
  eventId: string | undefined,
  reels: { ready: number; total: number },
  staff: boolean,
) {
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const latest = useRef({ reels, staff });
  useEffect(() => {
    latest.current = { reels, staff };
  }, [reels, staff]);

  useEffect(() => {
    if (!eventId) return;

    const ping = () => {
      void broadcastEventSync(client, eventId, {
        type: "surface_heartbeat",
        surface: "screen",
        sentAt: Date.now(),
        reelsReady: latest.current.reels.ready,
        reelsTotal: latest.current.reels.total,
        staff: latest.current.staff,
        sound: isProjectorSoundOn(),
        fullscreen: isProjectorFullscreenActive(),
        fault: getProjectorFault(),
        nowPlaying: getProjectorNowPlaying(),
      });
    };

    ping();
    const id = window.setInterval(ping, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [client, eventId]);
}
