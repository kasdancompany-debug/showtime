"use client";

import { useEffect, useRef } from "react";

import { subscribeEventSync } from "@/lib/realtime/event-sync";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function playNotes() {
  const ctx = new AudioContext();
  [523.25, 659.25, 783.99].forEach((hz, i) => {
    const at = ctx.currentTime + 0.1 + i * 0.35;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.35, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.65);
  });
  window.setTimeout(() => void ctx.close(), 2_500);
}

/** Plays three notes when the desk asks. Ignored once the show has started. */
export function useProjectorSoundTest(eventId: string | undefined, allowed: boolean) {
  const allowedRef = useRef(allowed);
  useEffect(() => {
    allowedRef.current = allowed;
  }, [allowed]);
  useEffect(() => {
    if (!eventId) return;
    return subscribeEventSync(createSupabaseBrowserClient(), eventId, (p) => {
      if (p.type === "sound_test" && allowedRef.current) playNotes();
    });
  }, [eventId]);
}
