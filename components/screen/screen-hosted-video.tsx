"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { broadcastEventSync } from "@/lib/realtime/event-sync";
import type { PlaybackCmd } from "@/lib/supabase/database.types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { readClipPosition, saveClipPosition } from "@/lib/showtime/clip-position";
import { startWatch, watchClip } from "@/lib/showtime/clip-watchdog";
import { isProjectorArmed } from "@/lib/showtime/projector-arm";
import { reassertProjectorFullscreenIfWanted } from "@/lib/showtime/projector-fullscreen";
import {
  applyProjectorElementAudio,
  setProjectorFault,
  setProjectorSoundBlocked,
  shouldPreferProjectorSound,
} from "@/lib/showtime/projector-playback";
import { cn } from "@/lib/utils";

const FIT_LS_KEY = "kasdan.screen.videoObjectFit";
const LOAD_STALL_MS = 45_000;

type ScreenRoomStatus = "ready" | "playing" | "paused";

type ScreenVideoFaultKind = "none" | "load_failed" | "autoplay_blocked" | "network" | "stall_timeout";

type Props = {
  eventId: string;
  /** Supabase `story_nodes.id` — new beat swaps `src` on the same element (no remount flash). */
  mediaInstanceId: string;
  src: string;
  /** The clip's other copy (saved or online), tried when this one won't play. */
  fallbackSrc?: string;
  /** Whether the show may move past a clip that can't be played. */
  maySkip?: boolean;
  /** Warm candidate reels (both A/B branches while voting, the winner once revealed) so branch advance starts without a stall. */
  prefetchSrcs?: string[];
  /** Room status for this surface — `load` runs in `ready` too (cue without autoplay). */
  roomStatus: ScreenRoomStatus;
  playbackCommand: PlaybackCmd;
  playbackCommandId: string;
  startPositionSeconds: number;
  /** When true, video is still loading commands but covered by another layer (e.g. ready slate). */
  visuallyObscured?: boolean;
  className?: string;
  onEnded: () => void | Promise<void>;
};

function readFitPref(): "contain" | "cover" {
  if (typeof window === "undefined") return "cover";
  try {
    const v = window.localStorage.getItem(FIT_LS_KEY);
    if (v === "contain") return "contain";
  } catch {
    /* ignore */
  }
  return "cover";
}

function mapMediaErrorMessage(el: HTMLVideoElement): { headline: string; hint: string; kind: ScreenVideoFaultKind } {
  const code = el.error?.code;
  if (code === MediaError.MEDIA_ERR_NETWORK) {
    return {
      kind: "network",
      headline: "Video failed to load",
      hint: "The screen lost contact with the video host or the transfer stalled. Check connectivity and the file URL.",
    };
  }
  if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
    return {
      kind: "load_failed",
      headline: "Video failed to load",
      hint: "The file may be missing, blocked by CORS, or not a format this browser can play. Use .mp4 or .webm.",
    };
  }
  if (code === MediaError.MEDIA_ERR_DECODE) {
    return {
      kind: "load_failed",
      headline: "Video failed to load",
      hint: "The browser could not decode this file. Re-encode the reel or try a different export.",
    };
  }
  if (code === MediaError.MEDIA_ERR_ABORTED) {
    return {
      kind: "load_failed",
      headline: "Video failed to load",
      hint: "Loading was interrupted before the file finished.",
    };
  }
  return {
    kind: "load_failed",
    headline: "Video failed to load",
    hint: "Check the reel URL in Show builder and that this screen can reach the file.",
  };
}

function isBenignPlayInterrupt(e: unknown): boolean {
  if (e instanceof DOMException) {
    if (e.name === "AbortError") return true;
    const m = e.message ?? "";
    if (/play\(\) request was interrupted/i.test(m)) return true;
    if (/media was removed from the document/i.test(m)) return true;
  }
  if (e instanceof Error) {
    const m = e.message ?? "";
    if (/play\(\) request was interrupted/i.test(m)) return true;
    if (/media was removed from the document/i.test(m)) return true;
  }
  return false;
}

/** Picture and sound ease in from black at the start of a clip and back out at the end. */
const FADE_IN_MS = 1_100;
const FADE_OUT_MS = 1_100;
/** Lets the slate clear before the picture comes up. */
const FADE_IN_DELAY_MS = 350;

/** Fade length at the end of a clip, kept short on very short clips. */
function fadeOutSeconds(duration: number): number {
  return Math.min(FADE_OUT_MS / 1000, duration / 5);
}
const CANPLAY_BEFORE_PLAY_MS = 20_000;

function waitUntilCanPlay(el: HTMLVideoElement, timeoutMs = CANPLAY_BEFORE_PLAY_MS): Promise<void> {
  if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for video to buffer"));
    }, timeoutMs);
    const cleanup = () => {
      el.removeEventListener("canplay", onReady);
      el.removeEventListener("loadeddata", onReady);
      window.clearTimeout(timer);
    };
    el.addEventListener("canplay", onReady, { once: true });
    el.addEventListener("loadeddata", onReady, { once: true });
  });
}

type PlayAttempt = "unmuted" | "muted" | "blocked";

/** Prefer sound after fullscreen was used once; otherwise start muted so the reel still rolls (no on-screen prompt). */
async function attemptProjectorPlayback(el: HTMLVideoElement, preferSound: boolean): Promise<PlayAttempt> {
  const tryUnmuted = async (): Promise<boolean> => {
    applyProjectorElementAudio(el, true);
    try {
      await el.play();
      return el.muted === false;
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotAllowedError") return false;
      throw e;
    }
  };
  const tryMuted = async (): Promise<boolean> => {
    applyProjectorElementAudio(el, false);
    try {
      await el.play();
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotAllowedError") return false;
      throw e;
    }
  };

  if (preferSound) {
    if (await tryUnmuted()) return "unmuted";
    if (await tryMuted()) return "muted";
    return "blocked";
  }
  if (await tryMuted()) return "muted";
  if (await tryUnmuted()) return "unmuted";
  return "blocked";
}

/**
 * Full-viewport HTML5 player: Supabase `playback_command` + `playback_command_id` only advance
 * `lastApplied` after a command actually runs, so a later `playing` + `play` update still applies.
 * Playback starts only after an explicit `play` command (host gesture on the desk), not on branch advance.
 */
export function ScreenHostedVideo({
  eventId,
  mediaInstanceId,
  src,
  fallbackSrc = "",
  maySkip = false,
  prefetchSrcs = [],
  roomStatus,
  playbackCommand,
  playbackCommandId,
  startPositionSeconds,
  visuallyObscured = false,
  className,
  onEnded,
}: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const [objectFit, setObjectFit] = useState<"contain" | "cover">("cover");
  const [faultKind, setFaultKind] = useState<ScreenVideoFaultKind>("none");
  const [reelRevealed, setReelRevealed] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [needsClick, setNeedsClick] = useState(false);
  const needsClickRef = useRef(false);
  /** Commands started since this page loaded. Anything else playing was under way before a reload. */
  const startedHere = useRef(new Set<string>());
  const blockSound = useCallback((blocked: boolean) => {
    needsClickRef.current = blocked;
    setNeedsClick(blocked);
    setProjectorSoundBlocked(blocked);
  }, []);
  const lastAppliedCommandId = useRef<string | null>(null);
  const loadTimerRef = useRef<number | undefined>(undefined);

  /** New beat / src: re-apply playback command and hide until the new reel is actually playing. */
  useEffect(() => {
    lastAppliedCommandId.current = null;
    setReelRevealed(false);
    setFadingOut(false);
    ref.current?.pause();
  }, [mediaInstanceId, src]);

  useEffect(() => {
    setObjectFit(readFitPref());
  }, []);

  const reportFault = useCallback(
    (message: string) => {
      setProjectorFault(message);
      void broadcastEventSync(client, eventId, {
        type: "projection_alert",
        kind: "video_error",
        message,
      });
    },
    [client, eventId],
  );

  const clearFault = useCallback(() => {
    setFaultKind("none");
    setProjectorFault(null);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (el && isProjectorArmed()) applyProjectorElementAudio(el, true);
    clearFault();
  }, [src, mediaInstanceId, clearFault]);

  useEffect(() => {
    if (!needsClick) return;
    const unlock = () => {
      const el = ref.current;
      blockSound(false);
      if (el) {
        const wasPlaying = !el.paused;
        applyProjectorElementAudio(el, true);
        if (wasPlaying) void el.play().catch(() => undefined);
      }
      reassertProjectorFullscreenIfWanted();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [needsClick, blockSound]);

  /** Both fades follow the clip's own position, so pausing, restarting and seeking stay correct. */
  useEffect(() => {
    let frame = 0;
    let savedAt = 0;
    const follow = () => {
      const el = ref.current;
      if (el && !el.paused && Number.isFinite(el.duration) && el.duration > 0) {
        const outSeconds = fadeOutSeconds(el.duration);
        const left = el.duration - el.currentTime;
        const level = Math.min(1, el.currentTime / (FADE_IN_MS / 1000), left / outSeconds);
        el.volume = Math.max(0, level);
        setFadingOut(left <= outSeconds);
        if (Date.now() - savedAt > 1_000 && lastAppliedCommandId.current) {
          savedAt = Date.now();
          saveClipPosition(lastAppliedCommandId.current, el.dataset.beat ?? "", el.currentTime);
        }
      }
      frame = window.requestAnimationFrame(follow);
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const armLoadTimeout = useCallback(() => {
    if (loadTimerRef.current) window.clearTimeout(loadTimerRef.current);
    const el = ref.current;
    if (!el) return;
    loadTimerRef.current = window.setTimeout(() => {
      const v = ref.current;
      if (!v || v !== el) return;
      if (v.error) return;
      if (v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;
      setFaultKind("stall_timeout");
      reportFault("Video load timeout (stalled)");
    }, LOAD_STALL_MS);
  }, [reportFault]);

  const disarmLoadTimeout = useCallback(() => {
    if (loadTimerRef.current) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onReadyEnough = () => {
      if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) disarmLoadTimeout();
    };
    const onPlaying = () => {
      disarmLoadTimeout();
      setFaultKind("none");
      if (isProjectorArmed() && el.muted && !needsClickRef.current) {
        applyProjectorElementAudio(el, true);
      }
    };
    el.addEventListener("loadeddata", onReadyEnough);
    el.addEventListener("canplay", onReadyEnough);
    el.addEventListener("playing", onPlaying);
    return () => {
      el.removeEventListener("loadeddata", onReadyEnough);
      el.removeEventListener("canplay", onReadyEnough);
      el.removeEventListener("playing", onPlaying);
    };
  }, [src, mediaInstanceId, disarmLoadTimeout]);

  useEffect(() => {
    disarmLoadTimeout();
    armLoadTimeout();
    return () => disarmLoadTimeout();
  }, [src, mediaInstanceId, armLoadTimeout, disarmLoadTimeout]);

  /** Buffer behind title slates so lifting to `playing` does not flash black. */
  useEffect(() => {
    const el = ref.current;
    if (!el || !visuallyObscured) return;
    const markReady = () => setReelRevealed(true);
    el.addEventListener("canplay", markReady, { once: true });
    el.addEventListener("loadeddata", markReady, { once: true });
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) markReady();
    return () => {
      el.removeEventListener("canplay", markReady);
      el.removeEventListener("loadeddata", markReady);
    };
  }, [visuallyObscured, src, mediaInstanceId]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (lastAppliedCommandId.current === playbackCommandId) return;

    let cancelled = false;

    const run = async (): Promise<boolean> => {
      switch (playbackCommand) {
        case "load": {
          if (!["ready", "playing", "paused"].includes(roomStatus)) return false;
          el.pause();
          const pos = startPositionSeconds;
          let seekApplied = false;
          const applySeek = () => {
            if (seekApplied) return;
            seekApplied = true;
            try {
              el.currentTime = pos;
            } catch {
              /* ignore */
            }
          };
          el.addEventListener("loadedmetadata", applySeek, { once: true });
          el.load();
          if (el.readyState >= HTMLMediaElement.HAVE_METADATA) applySeek();
          return true;
        }
        case "pause": {
          if (!["playing", "paused"].includes(roomStatus)) return false;
          el.pause();
          if (startedHere.current.size === 0) {
            const at = readClipPosition({ beatId: mediaInstanceId });
            if (at !== null) el.currentTime = at;
            startedHere.current.add(playbackCommandId);
          }
          return true;
        }
        case "play":
        case "restart": {
          if (roomStatus !== "playing") return false;
          if (!reelRevealed) {
            try {
              await waitUntilCanPlay(el, CANPLAY_BEFORE_PLAY_MS);
            } catch {
              /* still attempt play — may be a slow edge network */
            }
          }
          const resumeAt =
            startedHere.current.size === 0 && playbackCommand === "play"
              ? readClipPosition({ commandId: playbackCommandId, beatId: mediaInstanceId })
              : null;
          if (playbackCommand === "restart") el.currentTime = 0;
          else if (resumeAt !== null) el.currentTime = resumeAt;
          else if (startPositionSeconds > 0) el.currentTime = startPositionSeconds;
          startedHere.current.add(playbackCommandId);

          const preferSound = shouldPreferProjectorSound();
          const result = await attemptProjectorPlayback(el, preferSound);

          if (result === "unmuted") {
            applyProjectorElementAudio(el, true);
            clearFault();
            setReelRevealed(true);
            return true;
          }
          if (result === "muted") {
            applyProjectorElementAudio(el, false);
            if (preferSound) {
              // Turning sound on without a click would make Chrome stop the picture.
              blockSound(true);
              reportFault("The big screen has no sound. Click it once.");
            }
            clearFault();
            setReelRevealed(true);
            return true;
          }
          setFaultKind("autoplay_blocked");
          reportFault("Autoplay / play() blocked (NotAllowedError)");
          return true;
        }
        default:
          return false;
      }
    };

    void (async () => {
      try {
        const ok = await run();
        if (cancelled || ref.current !== el) return;
        if (ok) lastAppliedCommandId.current = playbackCommandId;
      } catch (e) {
        if (cancelled || ref.current !== el) return;
        if (isBenignPlayInterrupt(e)) return;
        reportFault(e instanceof Error ? e.message : "play() failed");
        setFaultKind("load_failed");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    playbackCommand,
    playbackCommandId,
    startPositionSeconds,
    roomStatus,
    mediaInstanceId,
    src,
    reelRevealed,
    reportFault,
    clearFault,
  ]);

  useEffect(() => {
    return () => {
      ref.current?.pause(); // eslint-disable-line react-hooks/exhaustive-deps
      disarmLoadTimeout();
    };
  }, [disarmLoadTimeout]);

  const maySkipRef = useRef(maySkip);
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    maySkipRef.current = maySkip;
    onEndedRef.current = onEnded;
  });

  /** Watches a clip that should be playing and gets it moving again if it stops. */
  useEffect(() => {
    if (roomStatus !== "playing") return;
    let state = startWatch(Date.now());
    let at = 0;
    const reopen = (from: string) => {
      const el = ref.current;
      if (!el) return;
      el.addEventListener(
        "loadedmetadata",
        () => {
          // Past a second attempt, step over the spot it stopped at.
          if (at > 0) el.currentTime = Math.min(at + (state.tries > 2 ? 1.5 : 0), Math.max(0, el.duration - 0.5));
        },
        { once: true },
      );
      if (el.src !== from) el.src = from;
      el.load();
      setReelRevealed(true);
      void attemptProjectorPlayback(el, shouldPreferProjectorSound()).catch(() => undefined);
    };
    const id = window.setInterval(() => {
      const el = ref.current;
      if (!el || el.ended || document.visibilityState !== "visible") {
        state = { ...state, since: Date.now() };
        return;
      }
      if (!el.error && el.currentTime > 0) at = el.currentTime;
      const result = watchClip(state, {
        now: Date.now(),
        time: el.currentTime,
        failed: Boolean(el.error),
        halted: el.paused && el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
        maySkip: maySkipRef.current,
      });
      state = result.state;
      switch (result.action) {
        case "recovered":
          clearFault();
          break;
        case "resume":
          void attemptProjectorPlayback(el, shouldPreferProjectorSound()).catch(() => undefined);
          break;
        case "reload":
          setProjectorFault("The clip stopped. The big screen is reopening it.");
          reopen(el.currentSrc || el.src);
          break;
        case "other_source":
          setProjectorFault("The clip won’t play. The big screen is trying its other copy.");
          reopen(fallbackSrc || el.currentSrc || el.src);
          break;
        case "skip":
          reportFault("A clip couldn’t be played, so the show moved past it.");
          void onEndedRef.current();
          break;
      }
    }, 1_000);
    return () => window.clearInterval(id);
  }, [roomStatus, mediaInstanceId, playbackCommandId, fallbackSrc, clearFault, reportFault]);

  /**
   * `visuallyObscured` means a title slate is covering this element on purpose (pre-show,
   * between beats) — a load/decode failure underneath it is an operator concern (already
   * broadcast via reportFault to /host), not something the audience should see dumped on the
   * projector. Only surface the overlay once the video is actually meant to be visible.
   */
  const showFaultOverlay = faultKind !== "none" && !visuallyObscured;
  const showReelPicture = !visuallyObscured && reelRevealed && !fadingOut;

  return (
    <div className={cn("relative isolate min-h-0 w-full flex-1 bg-black", className, showFaultOverlay && "z-50")}>
      {prefetchSrcs
        .filter((s) => s && s !== src)
        .map((s) => (
          <video
            key={s}
            aria-hidden
            className="pointer-events-none absolute size-0 overflow-hidden opacity-0"
            src={s}
            playsInline
            muted
            preload="auto"
          />
        ))}
      <video
        ref={ref}
        data-projector-video
        data-beat={mediaInstanceId}
        className={cn(
          "absolute inset-0 h-full w-full bg-black transition-opacity ease-in-out",
          objectFit === "cover" ? "object-cover" : "object-contain",
          showReelPicture ? "opacity-100" : "opacity-0",
        )}
        style={{
          transitionDuration: `${showReelPicture ? FADE_IN_MS : FADE_OUT_MS}ms`,
          transitionDelay: showReelPicture ? `${FADE_IN_DELAY_MS}ms` : "0ms",
        }}
        src={src}
        playsInline
        autoPlay={false}
        controls={false}
        preload="auto"
        onEnded={() => {
          void onEnded();
        }}
        onError={() => {
          disarmLoadTimeout();
          const el = ref.current;
          if (!el?.error) {
            setFaultKind("load_failed");
            reportFault("Video element error (unknown code)");
            return;
          }
          const mapped = mapMediaErrorMessage(el);
          setFaultKind(mapped.kind === "network" ? "network" : "load_failed");
          reportFault(`Video element error: ${mapped.headline}`);
        }}
      />

      {needsClick ? (
        <p className="absolute bottom-4 left-4 z-40 rounded bg-black/70 px-3 py-2 text-sm text-white/80">
          Click once for sound
        </p>
      ) : null}
      {showFaultOverlay ? (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-[var(--sh-black)] px-6 text-center">
          <p className="sh-display text-[clamp(1.75rem,5vw,3.5rem)]">
            One moment<span className="sh-accent">.</span>
          </p>
          <p className="max-w-lg text-[clamp(0.95rem,2.2vw,1.15rem)] text-[var(--sh-cream-dim)]">
            {faultKind === "autoplay_blocked" ? "Click this screen once to start the picture." : "The picture will be right back."}
          </p>
        </div>
      ) : null}

    </div>
  );
}
