"use client";

import { useEffect, useRef, useState } from "react";

import { localReelUrl, openSavedReel } from "@/lib/showtime/local-reels";
import { isProjectorArmed } from "@/lib/showtime/projector-arm";
import { setProjectorSoundBlocked } from "@/lib/showtime/projector-playback";

export type DeckClip = {
  /** Changes whenever a different clip should start, even if the file is the same. */
  key: string;
  url: string;
  startAt?: number;
  loop?: boolean;
};

type Props = {
  /** What should be on screen. Null fades to nothing. */
  clip: DeckClip | null;
  /** Buffered ahead on the spare player. */
  next: DeckClip | null;
  fadeMs: number;
  /** Let the last seconds overlap with the next clip instead of playing right to the end. */
  overlap: boolean;
  onEnded: (key: string) => void;
  /** The clip wouldn't play from the saved copy or online. */
  onFailed: (key: string) => void;
  onProgress?: (key: string, seconds: number) => void;
};

const TICK_MS = 80;
/** A clip that hasn't moved for this long gets its other copy, then is given up on. */
const STALL_MS = 5_000;
const SAVED_LOOKUP_MS = 1_500;

type Deck = { el: HTMLVideoElement; key: string | null; url: string; level: number; triedOther: boolean };

/** Two stacked players. One fades in over the other, picture and sound together, so clips never cut to black. */
export function ClipDecks({ clip, next, fadeMs, overlap, onEnded, onFailed, onProgress }: Props) {
  const refs = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)] as const;
  const [refA, refB] = refs;
  const decks = useRef<[Deck, Deck] | null>(null);
  const active = useRef<0 | 1>(0);
  /** The clip that has the screen, or null while fading to nothing. */
  const current = useRef<string | null>(null);
  const finished = useRef<string | null>(null);
  const muted = useRef(false);
  const [needsClick, setNeedsClick] = useState(false);

  const live = useRef({ clip, fadeMs, overlap, onEnded, onFailed, onProgress });
  useEffect(() => {
    live.current = { clip, fadeMs, overlap, onEnded, onFailed, onProgress };
  });

  useEffect(() => {
    const make = (el: HTMLVideoElement): Deck => ({ el, key: null, url: "", level: 0, triedOther: false });
    if (refA.current && refB.current) decks.current = [make(refA.current), make(refB.current)];
    const both = decks.current;
    return () => {
      both?.forEach((d) => {
        d.el.pause();
        d.el.removeAttribute("src");
        d.el.load();
      });
      decks.current = null;
    };
  }, [refA, refB]);

  const load = (deck: Deck, target: DeckClip) => {
    deck.key = target.key;
    deck.url = target.url;
    deck.triedOther = false;
    deck.level = 0;
    deck.el.loop = target.loop === true;
    deck.el.src = localReelUrl(target.url) ?? target.url;
    deck.el.load();
    const startAt = target.startAt ?? 0;
    if (startAt > 0) {
      deck.el.addEventListener("loadedmetadata", () => {
        if (deck.key === target.key) deck.el.currentTime = Math.min(startAt, Math.max(0, deck.el.duration - 1));
      }, { once: true });
    }
  };

  const play = (deck: Deck) => {
    const key = deck.key;
    const start = async () => {
      const wantSound = isProjectorArmed() && !muted.current;
      deck.el.muted = !wantSound;
      try {
        await deck.el.play();
      } catch (e) {
        if (!(e instanceof DOMException) || e.name !== "NotAllowedError" || deck.key !== key) return;
        // Chrome holds sound back until someone clicks. Keep the picture going meanwhile.
        muted.current = true;
        setProjectorSoundBlocked(true);
        setNeedsClick(true);
        deck.el.muted = true;
        await deck.el.play().catch(() => undefined);
      }
    };
    void start();
  };

  /* Swap to the clip that should be showing. */
  const clipKey = clip?.key ?? null;
  useEffect(() => {
    let cancelled = false;
    const swap = async () => {
      const target = live.current.clip;
      if (!target) {
        current.current = null;
        return;
      }
      if (!localReelUrl(target.url)) await openSavedReel(target.url, SAVED_LOOKUP_MS);
      const both = decks.current;
      if (cancelled || !both) return;
      // A player whose clip never showed is free too, so the picture before it stays up underneath.
      const spare: 0 | 1 = both[active.current].level === 0 ? active.current : active.current === 0 ? 1 : 0;
      // Whichever player already buffered it, or the one that isn't on screen.
      const ready = both.findIndex((d) => d.key === target.key && d.level === 0) as -1 | 0 | 1;
      const index = ready === -1 ? spare : ready;
      const deck = both[index];
      if (ready === -1) load(deck, target);
      active.current = index;
      current.current = target.key;
      finished.current = null;
      play(deck);
    };
    void swap();
    return () => {
      cancelled = true;
    };
  }, [clipKey]);

  /* Buffer the next clip once the spare player is free. */
  const nextRef = useRef(next);
  useEffect(() => {
    nextRef.current = next;
  });

  useEffect(() => {
    let last = Date.now();
    let movedAt = Date.now();
    let seen = "";
    let seenTime = -1;
    const id = window.setInterval(() => {
      const both = decks.current;
      if (!both) return;
      const now = Date.now();
      const step = Math.min(1, (now - last) / Math.max(1, live.current.fadeMs));
      last = now;

      both.forEach((deck, i) => {
        const wanted = i === active.current && deck.key !== null && deck.key === current.current;
        const showing = wanted && (deck.level > 0 || deck.el.currentTime > 0 || !deck.el.paused) && deck.el.readyState >= 2;
        if (wanted && showing) deck.level = Math.min(1, deck.level + step);
        else if (!wanted && deck.level > 0) {
          // The old picture stays put underneath until the new one covers it.
          const cover = both[active.current];
          const covered = current.current !== null && active.current !== i;
          deck.level = covered ? (cover.level >= 1 ? 0 : deck.level) : Math.max(0, deck.level - step);
          if (deck.level === 0) {
            deck.el.pause();
            deck.key = null;
          }
        }
        const cover = both[active.current];
        const under = !wanted && current.current !== null && active.current !== i;
        deck.el.style.opacity = String(deck.level);
        deck.el.style.zIndex = wanted ? "2" : "1";
        // Equal-power, so the sound doesn't dip in the middle of a crossfade.
        deck.el.volume = Math.sin(((under ? Math.max(0, deck.level - cover.level) : deck.level) * Math.PI) / 2);
      });

      const deck = both[active.current];
      const spare = both[active.current === 0 ? 1 : 0];
      const upcoming = nextRef.current;
      if (upcoming && deck.level >= 1 && spare.level === 0 && spare.key !== upcoming.key) {
        load(spare, upcoming);
        spare.el.pause();
      }

      const key = current.current;
      if (key === null || deck.key !== key || finished.current === key || key !== live.current.clip?.key) return;
      const { el } = deck;
      if (el.duration > 0 && !el.loop) {
        const lead = live.current.overlap ? Math.min(live.current.fadeMs / 1000, el.duration / 4) : 0;
        if (el.ended || (lead > 0 && el.duration - el.currentTime <= lead)) {
          finished.current = key;
          live.current.onEnded(key);
          return;
        }
      }
      if (seen !== key || el.currentTime !== seenTime || document.visibilityState !== "visible") {
        if (seen !== key || Math.floor(el.currentTime) !== Math.floor(seenTime)) live.current.onProgress?.(key, el.currentTime);
        seen = key;
        seenTime = el.currentTime;
        if (!el.error) movedAt = now;
      }
      if (!el.error && now - movedAt < STALL_MS) return;
      movedAt = now;
      if (!deck.triedOther) {
        const at = el.currentTime;
        const other = el.src === deck.url ? (localReelUrl(deck.url) ?? deck.url) : deck.url;
        deck.triedOther = true;
        el.src = other;
        el.load();
        if (at > 0) el.addEventListener("loadedmetadata", () => (el.currentTime = at), { once: true });
        play(deck);
      } else {
        finished.current = key;
        live.current.onFailed(key);
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  /* Any click or key turns the sound on. */
  useEffect(() => {
    const unlock = () => {
      if (navigator.userActivation?.hasBeenActive === false) return;
      if (muted.current) setProjectorSoundBlocked(false);
      muted.current = false;
      setNeedsClick(false);
      decks.current?.forEach((d) => {
        d.el.muted = false;
        if (d.key !== null && d.key === current.current) void d.el.play().catch(() => undefined);
      });
    };
    window.addEventListener("click", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  return (
    <>
      {refs.map((ref, i) => (
        <video
          key={i}
          ref={ref}
          data-preshow-video={i}
          className="absolute inset-0 h-full w-full object-contain"
          style={{ opacity: 0 }}
          playsInline
          preload="auto"
        />
      ))}
      {needsClick ? (
        <p className="absolute bottom-4 left-4 z-10 rounded bg-black/70 px-3 py-2 text-sm text-white/80">Click once for sound</p>
      ) : null}
    </>
  );
}
