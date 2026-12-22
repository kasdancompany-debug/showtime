"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

import {
  localReelUrl,
  pruneLocalReels,
  requestLocalReel,
  subscribeLocalReels,
} from "@/lib/showtime/local-reels";
import { resolveStoryVideoUrl } from "@/lib/showtime/video-url";
import type { Database } from "@/lib/supabase/database.types";
import { listStoryNodesForEvent, type StoryNodeRow } from "@/lib/supabase/event-room";

const RETRY_MS = 20_000;

/** /screen: copies every reel in this show to this computer and reports how many are saved. */
export function useLocalReels(
  client: SupabaseClient<Database> | null,
  eventId: string | undefined,
  /** Changes when the builder replaces the show's beats, which re-reads the reel list. */
  currentNodeId: string | undefined,
  /** Pre-show and opening clips, saved after the film's own. */
  extraUrls: string[] = [],
) {
  const extraKey = extraUrls.join("\n");
  const [urls, setUrls] = useState<string[]>([]);
  /** The whole story, held here so the show can carry on without a connection. */
  const [beats, setBeats] = useState<StoryNodeRow[]>([]);
  const [, rerender] = useState(0);

  useEffect(() => subscribeLocalReels(() => rerender((n) => n + 1)), []);

  useEffect(() => {
    if (!client || !eventId || !currentNodeId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const nodes = await listStoryNodesForEvent(client, eventId);
        if (cancelled || nodes.length === 0) return;
        setBeats((prev) => (JSON.stringify(prev) === JSON.stringify(nodes) ? prev : nodes));
        const next = [
          ...new Set(
            nodes
              .map((n) => n.video_url)
              .concat(extraKey ? extraKey.split("\n") : [])
              .map((url) => resolveStoryVideoUrl(url, window.location.origin))
              .filter((u): u is string => Boolean(u)),
          ),
        ];
        setUrls((prev) => (prev.join("\n") === next.join("\n") ? prev : next));
        next.forEach(requestLocalReel);
        void pruneLocalReels(next);
      } catch {
        /* streaming still works; retried below */
      }
    };
    void load();
    const id = window.setInterval(() => void load(), RETRY_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [client, eventId, currentNodeId, extraKey]);

  return { beats, ready: urls.filter((u) => localReelUrl(u)).length, total: urls.length };
}
