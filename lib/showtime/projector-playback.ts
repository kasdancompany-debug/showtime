import { isProjectorArmed, markProjectorArmed } from "@/lib/showtime/projector-arm";

export const PROJECTOR_VIDEO_SELECTOR = "[data-projector-video]";

let soundBlocked = false;

/** Chrome mutes a page that reloaded until someone clicks it. */
export function setProjectorSoundBlocked(blocked: boolean): void {
  soundBlocked = blocked;
}

let fault: string | null = null;

/** Picture trouble in plain words. The heartbeat carries it to the desk. */
export function setProjectorFault(message: string | null): void {
  fault = message;
}

export function getProjectorFault(): string | null {
  return fault;
}

let nowPlaying: string | null = null;

/** The pre-show clip on the big screen, for the desk. */
export function setProjectorNowPlaying(label: string | null): void {
  nowPlaying = label;
}

export function getProjectorNowPlaying(): string | null {
  return nowPlaying;
}

export function isProjectorSoundOn(): boolean {
  return isProjectorArmed() && !soundBlocked;
}

export function applyProjectorElementAudio(el: HTMLVideoElement, wantSound: boolean): void {
  el.muted = !wantSound;
  el.volume = 1;
  el.defaultMuted = !wantSound;
}

/** Set when the operator enters fullscreen once; all later desk cues may use sound. */
export function shouldPreferProjectorSound(): boolean {
  return isProjectorArmed();
}

export function getProjectorVideoElement(): HTMLVideoElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLVideoElement>(PROJECTOR_VIDEO_SELECTOR);
}

/** After entering fullscreen (user gesture), unlock audio on the current reel without an on-screen prompt. */
export function unmuteProjectorVideoIfPresent(): void {
  const el = getProjectorVideoElement();
  if (!el) return;
  applyProjectorElementAudio(el, true);
  if (!el.paused) void el.play().catch(() => {});
}

export function unlockProjectorSound(): void {
  if (isProjectorArmed() && !soundBlocked) return;
  markProjectorArmed();
  unmuteProjectorVideoIfPresent();
}

export function onProjectorFullscreenEntered(): void {
  markProjectorArmed();
  unmuteProjectorVideoIfPresent();
}
