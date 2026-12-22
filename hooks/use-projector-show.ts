"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { useScreenSupabaseDisplay } from "@/hooks/use-screen-supabase-display";
import { autopilotStep } from "@/lib/showtime/autopilot";
import { offlineClipEnded, offlinePick, offlineTick, type OfflineShow } from "@/lib/showtime/offline-show";
import { preshowOff } from "@/lib/showtime/preshow";
import { startFilmPatch } from "@/lib/showtime/preshow-steps";
import { serverNow } from "@/lib/showtime/server-clock";
import { runAutopilotStep } from "@/lib/showtime/show-steps";
import { ensureStaffSession } from "@/lib/staff/ensure-staff-session";
import { isRoomReachable, withTimeout } from "@/lib/supabase/connectivity";
import type { VoteAb } from "@/lib/supabase/database.types";
import { getEventById, updateEventFrom, type EventRow, type StoryNodeRow } from "@/lib/supabase/event-room";
import { withPlaybackCommand } from "@/lib/supabase/playback-command";

type Screen = ReturnType<typeof useScreenSupabaseDisplay>;

/** How long the operator desk gets to make a move before the projector makes it. */
const DESK_GRACE_MS = 7_000;
/** Once the desk has missed a step, the projector keeps the usual pace until the desk moves again. */
const DESK_AWAY_GRACE_MS = 600;
const RETRY_MS = 4_000;
const REQUEST_MS = 6_000;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Keeps the show moving from the projector.
 *
 * Online, it reports the end of each clip and steps in if autopilot is on but the desk has gone
 * quiet. If the internet drops, it runs its own copy of the show from the saved clips, with A and B
 * on the keyboard for a show of hands, and hands the room back once the connection returns.
 */
export function useProjectorShow(remote: Screen, beats: StoryNodeRow[]) {
  const { supabase, event, tallies, adopt, refreshEvent } = remote;
  const [offline, setOffline] = useState<OfflineShow | null>(null);
  const [, tick] = useState(0);

  const live = useRef({ event, tallies, beats, offline });
  useEffect(() => {
    live.current = { event, tallies, beats, offline };
  });

  const goOffline = useCallback((change: (show: OfflineShow) => OfflineShow) => {
    const now = live.current;
    const ev = now.event;
    if (now.offline || !ev?.current_node_id || now.beats.length === 0) return;
    const { a, b } = now.tallies;
    const show = change({
      status: "playing",
      beatId: ev.current_node_id,
      commandId: ev.playback_command_id,
      since: serverNow(),
      voteEndsAt: null,
      winner: ev.winner,
      winnerSource: ev.winner_source,
      counted: a === b ? null : a > b ? "A" : "B",
    });
    now.offline = show;
    setOffline(show);
  }, []);

  /** Two misses in a row, so one lost request doesn't take the show offline. */
  const isOffline = useCallback(async () => {
    if (!supabase || (await isRoomReachable(supabase))) return false;
    await wait(1_500);
    return !(await isRoomReachable(supabase));
  }, [supabase]);

  /** The clip on the big screen finished. */
  const onClipEnded = useCallback(async () => {
    if (live.current.offline) {
      setOffline((s) => (s?.status === "playing" ? offlineClipEnded(s, live.current.beats, serverNow()) : s));
      return;
    }
    const ev = live.current.event;
    const node = live.current.beats.find((b) => b.id === ev?.current_node_id) ?? remote.currentNode;
    if (!supabase || !ev || !node || ev.status !== "playing") return;
    const stillHere = () => {
      const now = live.current;
      return !now.offline && now.event?.status === "playing" && now.event.playback_command_id === ev.playback_command_id;
    };
    for (let attempt = 0; stillHere(); attempt++) {
      if (attempt > 0) await wait(2_000);
      if (!stillHere()) return;
      try {
        if (attempt > 0) await withTimeout(ensureStaffSession(supabase), REQUEST_MS);
        await withTimeout(
          updateEventFrom(
            supabase,
            ev,
            node.is_ending
              ? {
                  status: "ended",
                  winner: null,
                  vote_ends_at: null,
                  ...withPlaybackCommand("load", { playback_position_seconds: 0 }),
                }
              : { status: "video_ended", vote_ends_at: null, ...withPlaybackCommand("pause") },
          ),
          REQUEST_MS,
        );
        await refreshEvent();
      } catch {
        // With autopilot off, someone is running this by hand, so hold here until they choose.
        if (ev.autopilot && (await isOffline()) && stillHere()) {
          goOffline((s) => offlineClipEnded(s, live.current.beats, serverNow()));
          return;
        }
      }
    }
  }, [supabase, remote.currentNode, refreshEvent, isOffline, goOffline]);

  /**
   * The opening has finished, so the first scene starts here at once and the room is told after.
   * If the internet has dropped, the show carries on from the saved clips.
   */
  const startFilm = useCallback(async () => {
    const ev = live.current.event;
    const node = live.current.beats.find((b) => b.id === ev?.current_node_id) ?? remote.currentNode;
    if (!supabase || !ev || !node || ev.status !== "ready" || live.current.offline) return;
    const patch = startFilmPatch(ev);
    const row: EventRow = { ...ev, ...patch };
    live.current.event = row;
    adopt(row, node);
    const stillHere = () =>
      !live.current.offline &&
      live.current.event?.status === "playing" &&
      live.current.event.playback_command_id === row.playback_command_id;
    for (let attempt = 0; stillHere(); attempt++) {
      if (attempt > 0) await wait(2_000);
      if (!stillHere()) return;
      try {
        if (attempt > 0) await withTimeout(ensureStaffSession(supabase), REQUEST_MS);
        const { data, error } = await withTimeout(
          supabase.from("events").update(patch).eq("id", ev.id).eq("status", "ready").select("id"),
          REQUEST_MS,
        );
        if (error) throw error;
        if (data?.length) return;
        // Nothing changed: either an earlier try got through, or the desk has moved the room.
        const now = await withTimeout(getEventById(supabase, ev.id), REQUEST_MS);
        if (now?.status !== "ready") {
          await refreshEvent();
          return;
        }
      } catch {
        if ((await isOffline()) && stillHere()) {
          goOffline((s) => s);
          return;
        }
      }
    }
  }, [supabase, remote.currentNode, adopt, refreshEvent, isOffline, goOffline]);

  /* Backup for a desk that has gone quiet, and the way offline from any slide. */
  const status = event?.status;
  const stage = event ? `${event.status}:${event.current_node_id}:${event.winner}:${event.vote_ends_at}` : "";
  const running = offline !== null;
  /** Whether the projector, not the desk, made the last move. */
  const movedHere = useRef(false);
  useEffect(() => {
    const ev = live.current.event;
    let graceMs = DESK_GRACE_MS;
    if (!supabase || !ev || running || !ev.autopilot) return;
    let holdMs: number;
    if (ev.status === "voting_open") {
      if (!ev.vote_ends_at) return;
      holdMs = Math.max(0, Date.parse(ev.vote_ends_at) - serverNow());
    } else {
      const step = autopilotStep({
        status: ev.status,
        winner: ev.winner,
        winnerSource: ev.winner_source,
        tied: live.current.tallies.a === live.current.tallies.b,
        blocked: false,
      });
      if (!step) return;
      holdMs = step.delayMs;
      if (movedHere.current) graceMs = DESK_AWAY_GRACE_MS;
      movedHere.current = false;
    }
    let cancelled = false;
    void (async () => {
      await wait(holdMs + graceMs);
      while (!cancelled) {
        if (await isOffline()) {
          if (cancelled) return;
          goOffline((s) =>
            ev.status === "winner_revealed"
              ? { ...s, status: "winner_revealed" }
              : ev.status === "video_ended"
                ? offlineClipEnded(s, live.current.beats, serverNow())
                : { ...s, status: "voting_closed" },
          );
          return;
        }
        try {
          if (ev.status !== "voting_open") movedHere.current = true;
          await runAutopilotStep(supabase, ev, live.current.beats);
          await refreshEvent();
        } catch {
          /* tried again below */
        }
        await wait(RETRY_MS);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, stage, status, running, event?.autopilot, isOffline, goOffline, refreshEvent]);

  /* The offline show's own clock. */
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      tick((n) => n + 1);
      setOffline((s) =>
        s &&
        offlineTick(s, live.current.beats, {
          now: serverNow(),
          newId: () => crypto.randomUUID(),
          random: Math.random,
        }),
      );
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);

  /* A or B on the projector's keyboard decides, but only while the internet is down. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      if ((key !== "A" && key !== "B") || e.ctrlKey || e.metaKey || e.altKey) return;
      const choice = key as VoteAb;
      if (live.current.offline) {
        setOffline((s) => s && offlinePick(s, choice, serverNow()));
        return;
      }
      const st = live.current.event?.status;
      if (st !== "playing" && st !== "video_ended" && st !== "voting_open" && st !== "voting_closed") return;
      const clipDone = document.querySelector<HTMLVideoElement>("[data-projector-video]")?.ended;
      if (st === "playing" && !clipDone) return;
      void isOffline().then((down) => {
        if (down) goOffline((s) => offlinePick({ ...s, status: "voting_closed" }, choice, serverNow()));
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOffline, goOffline]);

  /* Back online: tell the room where the show really is, then follow it again. Only during a clip
     or at the end, so a vote never changes hands halfway through. */
  const canRejoin = offline?.status === "playing" || offline?.status === "ended";
  const rejoinKey = canRejoin ? `${offline?.status}:${offline?.commandId}` : "";
  useEffect(() => {
    if (!supabase || !canRejoin) return;
    let cancelled = false;
    void (async () => {
      while (!cancelled) {
        const show = live.current.offline;
        const ev = live.current.event;
        if (!show || !ev) return;
        try {
          await withTimeout(ensureStaffSession(supabase), REQUEST_MS);
          const { data } = await withTimeout(
            supabase
              .from("events")
              .update({
                status: show.status,
                current_node_id: show.beatId,
                winner: null,
                winner_source: null,
                vote_ends_at: null,
                playback_command: show.status === "ended" ? "load" : "play",
                playback_command_id: show.commandId,
                playback_position_seconds: 0,
                ...preshowOff(ev),
              })
              .eq("id", ev.id)
              .select("*")
              .maybeSingle(),
            REQUEST_MS,
          );
          const node = live.current.beats.find((b) => b.id === show.beatId);
          const same = live.current.offline?.commandId === show.commandId && live.current.offline.status === show.status;
          if (!cancelled && data && node && same) {
            adopt(data, node);
            setOffline(null);
            return;
          }
        } catch {
          /* still offline */
        }
        await wait(RETRY_MS);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, canRejoin, rejoinKey, adopt]);

  const screen = useMemo((): Screen => {
    if (!offline || !event) return remote;
    const node = beats.find((b) => b.id === offline.beatId) ?? null;
    const shown: EventRow = {
      ...event,
      status: offline.status,
      current_node_id: offline.beatId,
      winner: offline.winner,
      winner_source: offline.winnerSource,
      vote_ends_at: offline.voteEndsAt === null ? null : new Date(offline.voteEndsAt).toISOString(),
      playback_command: offline.status === "ended" ? "load" : "play",
      playback_command_id: offline.commandId,
      playback_position_seconds: 0,
      screen_show_live_vote_counts: false,
      screen_show_closed_tally: false,
    };
    return { ...remote, event: shown, currentNode: node, tallies: { a: 0, b: 0 }, pctA: 50, pctB: 50 };
  }, [offline, event, beats, remote]);

  const countdownSec = offline
    ? offline.voteEndsAt === null
      ? null
      : Math.max(0, Math.ceil((offline.voteEndsAt - serverNow()) / 1000))
    : remote.countdownSec;

  return {
    screen: { ...screen, countdownSec },
    offline: offline !== null,
    /** Offline with no usable count: the room votes by hand. */
    showOfHands: offline !== null && offline.counted === null,
    onClipEnded,
    startFilm,
  };
}
