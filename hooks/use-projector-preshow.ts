"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { useScreenSupabaseDisplay } from "@/hooks/use-screen-supabase-display";
import { autoStartDue, hasPlaylist, hasPreshow, parsePreshow, preshowClips, preshowStage } from "@/lib/showtime/preshow";
import { engagePatch, movePreshow, startPreshowPatch } from "@/lib/showtime/preshow-steps";
import { ensureStaffSession } from "@/lib/staff/ensure-staff-session";
import type { PreshowStage } from "@/lib/supabase/database.types";
import { fetchAudienceMemberCount, getEventById, type EventRow } from "@/lib/supabase/event-room";
import { withTimeout } from "@/lib/supabase/connectivity";

type Screen = ReturnType<typeof useScreenSupabaseDisplay>;

const REQUEST_MS = 6_000;
const RETRY_MS = 3_000;
const CROWD_POLL_MS = 10_000;
/** How long E is held on the projector's keyboard to engage. */
export const ENGAGE_KEY_MS = 1_000;

/**
 * The projector's side of the pre-show. It moves its own picture first and tells the room second, so
 * a scheduled start or an E held on its keyboard works even if the internet has just dropped.
 */
export function useProjectorPreshow(remote: Screen, offline: boolean) {
  const { supabase, event, currentNode, adopt } = remote;
  const json = event?.preshow;
  const preshow = useMemo(() => parsePreshow(json), [json]);
  const stage = offline ? "off" : preshowStage(event);
  const uses = hasPreshow(preshow);
  const clipUrls = useMemo(() => preshowClips(preshow).map((c) => c.url), [preshow]);

  const live = useRef({ event, currentNode, stage });
  useEffect(() => {
    live.current = { event, currentNode, stage };
  });

  const move = useCallback(
    async (from: PreshowStage[], patch: Partial<EventRow> & { preshow_stage: PreshowStage }) => {
      const { event: ev, currentNode: node, stage: at } = live.current;
      if (!supabase || !ev || !node || ev.status !== "ready" || !from.includes(at)) return;
      adopt({ ...ev, ...patch }, node);
      live.current = { event: { ...ev, ...patch }, currentNode: node, stage: patch.preshow_stage };
      while (live.current.stage === patch.preshow_stage && live.current.event?.id === ev.id) {
        try {
          if (await withTimeout(movePreshow(supabase, ev.id, from, patch), REQUEST_MS)) return;
          // Nothing changed: an earlier try got through, the desk got there first, or no passcode yet.
          const now = await withTimeout(getEventById(supabase, ev.id), REQUEST_MS);
          if (now && (now.status !== "ready" || !from.includes(now.preshow_stage))) return;
          await withTimeout(ensureStaffSession(supabase), REQUEST_MS);
        } catch {
          /* tried again below; the picture is already moving */
        }
        await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
      }
    },
    [supabase, adopt],
  );

  /* Starts by itself at the set time. */
  const waiting = uses && hasPlaylist(preshow) && stage === "off" && event?.status === "ready" && event.preshow_auto === true;
  useEffect(() => {
    if (!waiting) return;
    const check = () => {
      if (autoStartDue(preshow.startTime, new Date())) void move(["off"], startPreshowPatch());
    };
    check();
    const id = window.setInterval(check, 1_000);
    return () => window.clearInterval(id);
  }, [waiting, preshow.startTime, move]);

  /* Backup for the desk: hold E on this keyboard to start the film. */
  const canEngage = uses && event?.status === "ready" && !offline && stage !== "opening";
  useEffect(() => {
    if (!canEngage) return;
    let timer: number | undefined;
    const release = () => window.clearTimeout(timer);
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.key.toUpperCase() !== "E" || e.ctrlKey || e.metaKey || e.altKey) return;
      release();
      timer = window.setTimeout(() => {
        const ev = live.current.event;
        if (ev) void move(["off", "running"], engagePatch(ev));
      }, ENGAGE_KEY_MS);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
    };
  }, [canEngage, move]);

  const [crowd, setCrowd] = useState(0);
  const eventId = event?.id;
  const counting = stage === "running";
  useEffect(() => {
    if (!supabase || !eventId || !counting) return;
    let cancelled = false;
    const load = () =>
      fetchAudienceMemberCount(supabase, eventId).then(
        (n) => {
          if (!cancelled) setCrowd(n);
        },
        () => undefined,
      );
    void load();
    const id = window.setInterval(() => void load(), CROWD_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [supabase, eventId, counting]);

  return { preshow, stage, clipUrls, crowd };
}
