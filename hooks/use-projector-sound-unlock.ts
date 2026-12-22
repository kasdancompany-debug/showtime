"use client";

import { useEffect } from "react";

import { unlockProjectorSound } from "@/lib/showtime/projector-playback";

/** Chrome allows sound after any click or key on the page, so any of them turns it on. */
export function useProjectorSoundUnlock() {
  useEffect(() => {
    const unlock = () => {
      if (navigator.userActivation?.hasBeenActive === false) return;
      unlockProjectorSound();
    };
    // A click made while the page was still loading counts too.
    if (navigator.userActivation?.hasBeenActive) unlockProjectorSound();
    window.addEventListener("click", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
}
