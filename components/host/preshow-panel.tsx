"use client";

import { useEffect, useRef, useState } from "react";

import { HoldButton } from "@/components/host/hold-button";
import { Button } from "@/components/ui/button";
import type { ScreenHealth } from "@/hooks/use-screen-presence-from-sync";
import type { useOperatorSupabaseRoom } from "@/hooks/use-operator-supabase-room";
import { autoStartDue, formatLength, formatTimeOfDay, hasPlaylist, totalSeconds } from "@/lib/showtime/preshow";
import { hasStoryVideoUrl } from "@/lib/showtime/video-url";

/** The projector normally starts itself. The desk steps in if it hasn't by then. */
const PROJECTOR_GRACE_MS = 5_000;

/** Lobby to film, in two moves: start the pre-show, then hold Engage. */
export function PreshowPanel({ op, screen }: { op: ReturnType<typeof useOperatorSupabaseRoom>; screen: ScreenHealth | null }) {
  const { preshow, preshowStage: stage } = op;
  const event = op.event;
  const playlist = hasPlaylist(preshow);
  const auto = event?.preshow_auto === true && preshow.startTime !== "";
  const { seconds, exact } = totalSeconds(preshow.clips);
  const filmReady = hasStoryVideoUrl(op.currentNode?.video_url);

  const [due, setDue] = useState(false);
  const armed = playlist && auto && stage === "off";
  useEffect(() => {
    if (!armed) return;
    const id = window.setInterval(() => setDue(autoStartDue(preshow.startTime, new Date())), 1_000);
    return () => {
      window.clearInterval(id);
      setDue(false);
    };
  }, [armed, preshow.startTime]);
  const startRef = useRef(op.startPreshow);
  useEffect(() => {
    startRef.current = op.startPreshow;
  });
  useEffect(() => {
    if (!due) return;
    const id = window.setTimeout(() => void startRef.current(), PROJECTOR_GRACE_MS);
    return () => window.clearTimeout(id);
  }, [due]);

  if (!event) return null;
  const now = screen?.nowPlaying;

  return (
    <div className="space-y-3" data-preshow-panel={stage}>
      <div>
        <p className="text-sm font-semibold text-[var(--kc-cream)]">
          {stage === "opening" ? "The opening is playing" : stage === "running" ? (event.preshow_held ? "Pre-show on hold" : "Pre-show is playing") : "Lobby is open"}
        </p>
        <p className="mt-0.5 text-sm text-[var(--kc-cream-dim)]" role="status">
          {stage === "opening"
            ? "The film starts by itself when it ends. You don’t need to press anything."
            : stage === "running"
              ? `On the big screen: ${now ?? "waiting for the projector"}. It keeps going until you engage the film.`
              : playlist
                ? `${preshow.clips.length} ${preshow.clips.length === 1 ? "clip" : "clips"}, ${exact ? "" : "at least "}${formatLength(seconds)}. ${
                    auto ? `Starts by itself at ${formatTimeOfDay(preshow.startTime)}.` : "Starts when you press the button."
                  }`
                : "No pre-show playlist. Engage plays the opening, then the film."}
        </p>
      </div>

      {stage !== "off" && screen && !screen.sound ? (
        <p className="text-sm font-semibold text-[var(--sh-gold)]" role="alert">
          The big screen has no sound. Click it once.
        </p>
      ) : null}

      {stage === "off" && playlist ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" className="host-primary-cta rounded-lg border-0" disabled={op.busy} onClick={() => void op.startPreshow()}>
            Start pre-show now
          </Button>
          {preshow.startTime ? (
            <Button type="button" variant="outline" className="rounded-lg" disabled={op.busy} aria-pressed={auto} onClick={() => void op.setPreshowAuto(!auto)}>
              {auto ? "Don’t start by itself" : `Start by itself at ${formatTimeOfDay(preshow.startTime)}`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {stage === "running" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className="rounded-lg" disabled={op.busy || event.preshow_held} onClick={() => void op.skipPreshowClip()}>
            Skip clip
          </Button>
          <Button type="button" variant="secondary" className="rounded-lg" disabled={op.busy} aria-pressed={event.preshow_held} onClick={() => void op.holdPreshow(!event.preshow_held)}>
            {event.preshow_held ? "Resume clips" : preshow.filler ? "Hold on the filler loop" : "Hold on the title card"}
          </Button>
          <Button type="button" variant="outline" className="rounded-lg" disabled={op.busy} onClick={() => void op.stopPreshow()}>
            Back to lobby
          </Button>
        </div>
      ) : null}

      {stage === "opening" ? (
        <Button type="button" variant="outline" className="rounded-lg" disabled={op.busy || !filmReady} onClick={() => void op.playFilmNow()}>
          Skip to the film
        </Button>
      ) : (
        <div>
          <HoldButton
            label="Hold to engage the film"
            holdingLabel="Keep holding…"
            disabled={op.busy || !filmReady}
            onHeld={() => void op.engageFilm()}
          />
          <p className="mt-1.5 text-xs text-[var(--kc-cream-dim)]">
            {filmReady
              ? "Hold for one second. If this desk loses its connection, hold E on the projector’s keyboard."
              : "The first scene needs a video in Show builder."}
          </p>
        </div>
      )}
    </div>
  );
}
