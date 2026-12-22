"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { JoinQr, LeaderCountdown, ShowtimeLockup, StageBackdrop } from "@/components/brand";
import { ClipDecks, type DeckClip } from "@/components/screen/clip-decks";
import { COUNTDOWN_SECONDS, formatLength, formatTimeOfDay, msUntil, type Preshow, type PreshowClip } from "@/lib/showtime/preshow";
import { readPreshowPosition, savePreshowPosition } from "@/lib/showtime/preshow-position";
import { isProjectorSoundOn, setProjectorFault, setProjectorNowPlaying } from "@/lib/showtime/projector-playback";
import { resolveStoryVideoUrl } from "@/lib/showtime/video-url";
import { cn } from "@/lib/utils";

const HUSH = -2;
const COUNTDOWN = -1;
/** Time for the picture to fade and the QR code to leave before anything else happens. */
const HUSH_MS = 2_200;
const MOVE = "duration-[1400ms] ease-[cubic-bezier(0.65,0,0.2,1)]";

/** One soft film-leader tick. */
function tick(last: boolean) {
  if (!isProjectorSoundOn()) return;
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = last ? 880 : 440;
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (last ? 0.35 : 0.12));
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
    osc.onended = () => void ctx.close();
  } catch {
    /* the picture carries on without it */
  }
}

/** Counts once a second from ten, then hands over. */
function OpeningCountdown({ onDone }: { onDone: () => void }) {
  const [left, setLeft] = useState(COUNTDOWN_SECONDS);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (left === 0) {
      done.current();
      return;
    }
    tick(left === 1);
    const id = window.setTimeout(() => setLeft(left - 1), 1_000);
    return () => window.clearTimeout(id);
  }, [left]);
  return (
    <div className="sh-rise absolute inset-0 z-10 flex items-center justify-center">
      <LeaderCountdown seconds={Math.max(1, left)} total={COUNTDOWN_SECONDS} className="w-[min(46vw,72vh)]" />
    </div>
  );
}

/** Shown when nothing can play: no filler loop, or its file won't open. */
function WaitingCard({ title }: { title: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center px-[6%] text-center">
      <p className="sh-eyebrow !text-[clamp(0.7rem,1.1vw,1rem)] !tracking-[0.38em]">Kasdan Showtime presents</p>
      <p className="sh-display mt-[3vh] text-[clamp(2rem,min(5.4vw,9.5vh),5.5rem)]">{title}</p>
      <p className="mt-[3vh] text-[clamp(1rem,1.7vw,1.5rem)] text-[var(--sh-cream-dim)]">Find your seat. The show begins shortly.</p>
    </div>
  );
}

function useStartsIn(showTime: string): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 500);
    return () => window.clearInterval(id);
  }, []);
  const left = msUntil(showTime, now);
  if (left === null) return "Starting soon";
  if (left <= 0) return "Starting soon";
  return left > 3_600_000 ? `Starts at ${formatTimeOfDay(showTime)}` : `Starts in ${formatLength(Math.ceil(left / 1000))}`;
}

type Props = {
  preshow: Preshow;
  stage: "running" | "opening";
  runId: string;
  held: boolean;
  /** The desk's skip counter. */
  skips: number;
  title: string;
  code: string;
  joinUrl: string;
  /** Phones in the room. */
  crowd: number;
  /** The last opening clip has finished, so the film should start now. */
  onOpeningEnded: () => void;
};

/**
 * Everything between the lobby and the film. While running, clips play beside the QR code. On Engage
 * the frame opens to the full screen and the opening leads straight into the first scene.
 */
export function ScreenPreshow({ preshow, stage, runId, held, skips, title, code, joinUrl, crowd, onOpeningEnded }: Props) {
  // Fixed for the run, so an edit in the builder can't change what is on screen.
  const [plan] = useState(preshow);
  const [clipIndex, setClipIndex] = useState(() => readPreshowPosition(runId, "running")?.index ?? 0);
  const [step, setStep] = useState(() => readPreshowPosition(runId, "opening")?.index ?? HUSH);
  const [resume] = useState(() => readPreshowPosition(runId, stage));
  const [fillerBroken, setFillerBroken] = useState(false);
  const opening = stage === "opening";

  /* The desk pressed Skip. */
  const seenSkips = useRef(skips);
  useEffect(() => {
    const pressed = skips > seenSkips.current;
    seenSkips.current = skips;
    if (pressed && !opening) setClipIndex((i) => Math.min(i + 1, plan.clips.length));
  }, [skips, opening, plan.clips.length]);

  const nextStep = useCallback(() => setStep((s) => (s === HUSH && !plan.countdown ? 0 : s + 1)), [plan.countdown]);
  useEffect(() => {
    if (!opening || step !== HUSH) return;
    const id = window.setTimeout(nextStep, HUSH_MS);
    return () => window.clearTimeout(id);
  }, [opening, step, nextStep]);

  const finished = opening && step >= plan.opening.length;
  const ended = useRef(onOpeningEnded);
  useEffect(() => {
    ended.current = onOpeningEnded;
  });
  useEffect(() => {
    if (finished) ended.current();
  }, [finished]);

  const toDeck = useCallback(
    (clip: PreshowClip | null | undefined, key: string, loop = false): DeckClip | null => {
      const url = clip ? resolveStoryVideoUrl(clip.url, window.location.origin) : null;
      if (!url) return null;
      const again = resume && key === `${stage}:${resume.index}` ? resume.seconds : 0;
      return { key, url, loop, startAt: again };
    },
    [resume, stage],
  );

  const filler = fillerBroken ? null : plan.filler;
  const listClip = !held ? plan.clips[clipIndex] : undefined;
  const showing = opening ? (step >= 0 ? plan.opening[step] : undefined) : (listClip ?? filler ?? undefined);
  const clip = useMemo(
    () =>
      opening
        ? toDeck(showing, `opening:${step}`)
        : listClip
          ? toDeck(listClip, `running:${clipIndex}`)
          : toDeck(showing, "filler", true),
    [opening, showing, step, listClip, clipIndex, toDeck],
  );
  const next = useMemo(() => {
    if (opening) return toDeck(plan.opening[Math.max(0, step + 1)], `opening:${Math.max(0, step + 1)}`);
    if (!listClip) return null;
    const after = plan.clips[clipIndex + 1];
    return after ? toDeck(after, `running:${clipIndex + 1}`) : toDeck(filler, "filler", true);
  }, [opening, plan, step, listClip, clipIndex, filler, toDeck]);

  /* A clip with an address that can't be used is stepped over, like one that won't play. */
  const unusable = Boolean(showing) && !clip;
  const moveOn = useCallback(
    (key: string) => {
      if (key === "filler") setFillerBroken(true);
      else if (key.startsWith("opening:")) setStep(Number(key.slice(8)) + 1);
      else setClipIndex(Number(key.slice(8)) + 1);
    },
    [],
  );
  const faultTimer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearTimeout(faultTimer.current);
      setProjectorFault(null);
    },
    [],
  );
  const failed = useCallback(
    (key: string) => {
      window.clearTimeout(faultTimer.current);
      faultTimer.current = window.setTimeout(() => setProjectorFault(null), 30_000);
      setProjectorFault(`“${showing?.label ?? "A clip"}” wouldn’t play, so the big screen moved past it.`);
      moveOn(key);
    },
    [showing, moveOn],
  );
  const showingKey = opening ? `opening:${step}` : listClip ? `running:${clipIndex}` : "filler";
  useEffect(() => {
    if (unusable) failed(showingKey);
  }, [unusable, failed, showingKey]);

  const label = opening && step < 0 ? "Countdown" : (showing?.label ?? "Title card");
  useEffect(() => {
    setProjectorNowPlaying(!opening && !listClip && showing ? `${label} (loop)` : label);
    return () => setProjectorNowPlaying(null);
  }, [label, opening, listClip, showing]);

  useEffect(() => {
    savePreshowPosition(runId, { stage, index: opening ? step : clipIndex, seconds: 0 });
  }, [runId, stage, opening, step, clipIndex]);
  const onProgress = useCallback(
    (key: string, seconds: number) => {
      if (key !== "filler") savePreshowPosition(runId, { stage, index: Number(key.slice(8)), seconds });
    },
    [runId, stage],
  );

  const startsIn = useStartsIn(plan.showTime);
  const joinHost = useMemo(() => {
    try {
      return new URL(joinUrl).host;
    } catch {
      return "";
    }
  }, [joinUrl]);

  return (
    <div className="absolute inset-0 overflow-hidden bg-[var(--sh-black)]" data-preshow={stage}>
      <div className={cn("absolute inset-0 transition-opacity duration-1000", opening && "opacity-0")}>
        <StageBackdrop curtains={false} />
      </div>

      {/* The picture. It keeps the screen's own shape, so nothing in a clip is ever cropped or covered. */}
      <div
        className={cn(
          "absolute left-0 top-0 z-10 overflow-hidden bg-black transition-[width,height]",
          MOVE,
          opening ? "h-full w-full" : "h-[78%] w-[78%]",
        )}
      >
        {!opening && !showing ? <WaitingCard title={title} /> : null}
        <ClipDecks
          clip={clip}
          next={next}
          fadeMs={opening ? (step < 0 ? 1_200 : 500) : 1_000}
          overlap={!opening || step < plan.opening.length - 1}
          onEnded={moveOn}
          onFailed={failed}
          onProgress={onProgress}
        />
        {opening && step === COUNTDOWN ? <OpeningCountdown onDone={nextStep} /> : null}
      </div>

      {/* Join column */}
      <aside
        className={cn(
          "absolute right-0 top-0 z-20 flex h-[78%] w-[22%] flex-col items-center justify-center px-[1.6%] text-center transition-[transform,opacity]",
          MOVE,
          opening && "translate-x-full opacity-0",
        )}
      >
        <p className="sh-eyebrow !text-[clamp(0.7rem,1.35vw,1.6rem)] !tracking-[0.22em]">Scan to join</p>
        {joinUrl ? <JoinQr url={joinUrl} className="mt-[2.4vh] w-[min(18.5vw,44vh)]" /> : null}
        <p className="mt-[2.4vh] font-mono text-[clamp(1.25rem,2.5vw,3rem)] font-medium leading-none tracking-[0.18em] text-[var(--sh-cream)]">
          {code}
        </p>
        {joinHost ? (
          <p className="sh-caption mt-[1.4vh] !text-[clamp(0.6rem,0.95vw,1.1rem)] normal-case !tracking-[0.04em]">{joinHost}/join</p>
        ) : null}
      </aside>

      {/* Show bar */}
      <footer
        className={cn(
          "absolute inset-x-0 bottom-0 z-20 flex h-[22%] items-center justify-between gap-[3vw] border-t-[0.35vh] border-[var(--sh-red)] bg-[var(--sh-black)] px-[3vw] transition-[transform,opacity]",
          MOVE,
          opening && "translate-y-full opacity-0",
        )}
      >
        <div className="min-w-0 text-left">
          <ShowtimeLockup studio className="text-[clamp(0.8rem,1.35vw,1.6rem)]" />
          <p className="sh-display mt-[1.2vh] truncate pb-[0.1em] text-[clamp(1.5rem,min(3.5vw,6.4vh),4.25rem)]">{title}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-heading text-[clamp(1.25rem,min(2.7vw,5vh),3.25rem)] font-black leading-none tabular-nums text-[var(--sh-cream)]" role="timer" aria-live="off">
            {startsIn}
          </p>
          {crowd > 1 && plan.crowdLine.trim() ? (
            <p className="mt-[1.6vh] text-[clamp(0.85rem,1.5vw,1.8rem)] text-[var(--sh-gold)]">
              <span className="font-semibold tabular-nums">{crowd}</span> {plan.crowdLine.trim()}
            </p>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
