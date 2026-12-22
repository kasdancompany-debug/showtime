"use client";

/**
 * Keeps full copies of a show's reels on the projector computer, so a clip that has started can't
 * stall on venue Wi-Fi. Copies live in Cache Storage and survive a page reload.
 */
const CACHE_NAME = "showtime-reels-v1";

const localUrls = new Map<string, string>();
const jobs = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let queue: Promise<void> = Promise.resolve();

async function openCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/** Opens the file as a video, so a damaged or unsupported clip shows up before the show does. */
function checkPlayable(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("video");
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      if (error) reject(error);
      else resolve();
    };
    const timer = window.setTimeout(() => finish(new Error("Clip took too long to open")), 20_000);
    el.preload = "metadata";
    el.onloadedmetadata = () => finish(el.duration > 0 ? undefined : new Error("Clip has no length"));
    el.onerror = () => finish(new Error("Clip can't be played"));
    el.src = src;
  });
}

async function copyReel(url: string): Promise<void> {
  if (localUrls.has(url)) return;
  const cache = await openCache();
  const saved = await cache?.match(url);
  let blob: Blob;
  if (saved) {
    blob = await saved.blob();
  } else {
    const res = await fetch(url, { credentials: "omit" });
    if (res.status !== 200) throw new Error(`Reel download failed (${res.status})`);
    blob = await res.blob();
    if (!blob.type.startsWith("video/")) throw new Error("Reel download was not a video");
    try {
      await cache?.put(url, new Response(blob, { headers: { "Content-Type": blob.type } }));
    } catch {
      /* disk full: this page load still plays from the copy it just downloaded */
    }
  }
  if (blob.size === 0) throw new Error("Reel download was empty");
  const localUrl = URL.createObjectURL(blob);
  try {
    await checkPlayable(localUrl);
  } catch (e) {
    URL.revokeObjectURL(localUrl);
    await cache?.delete(url);
    throw e;
  }
  keepLocalUrl(url, localUrl);
}

function keepLocalUrl(url: string, localUrl: string): void {
  if (localUrls.has(url)) URL.revokeObjectURL(localUrl);
  else localUrls.set(url, localUrl);
}

/** Opens a copy saved before a page reload, without downloading. Resolves either way within the limit. */
export async function openSavedReel(url: string, limitMs = 2_500): Promise<void> {
  const open = async () => {
    const saved = await (await openCache())?.match(url);
    if (!saved || localUrls.has(url)) return;
    const localUrl = URL.createObjectURL(await saved.blob());
    try {
      await checkPlayable(localUrl);
      keepLocalUrl(url, localUrl);
      listeners.forEach((l) => l());
    } catch {
      URL.revokeObjectURL(localUrl);
    }
  };
  await Promise.race([
    open().catch(() => undefined),
    new Promise((resolve) => window.setTimeout(resolve, limitMs)),
  ]);
}

/** One at a time, so the opening reel finishes first. Failed copies can be requested again. */
export function requestLocalReel(url: string): void {
  if (localUrls.has(url) || jobs.has(url)) return;
  const job = queue.then(() => copyReel(url)).catch(() => undefined).then(() => {
    jobs.delete(url);
    listeners.forEach((l) => l());
  });
  jobs.set(url, job);
  queue = job;
}

/** Drops saved copies this show no longer uses, so old films don't fill the disk. */
export async function pruneLocalReels(keep: string[]): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  const wanted = new Set(keep.map((u) => new URL(u).href));
  try {
    for (const req of await cache.keys()) {
      if (!wanted.has(req.url)) await cache.delete(req);
    }
  } catch {
    /* tidy-up only */
  }
}

export function localReelUrl(url: string): string | null {
  return localUrls.get(url) ?? null;
}

export function subscribeLocalReels(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
