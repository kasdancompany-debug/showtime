"use client";

const SCAN_BYTES = 4 * 1024 * 1024;
const MAX_HEIGHT = 1088;
const MAX_BITS_PER_SECOND = 25_000_000;

function readMeta(file: File): Promise<{ duration: number; height: number } | null> {
  return new Promise((resolve) => {
    const src = URL.createObjectURL(file);
    const el = document.createElement("video");
    const finish = (value: { duration: number; height: number } | null) => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(src);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 15_000);
    el.preload = "metadata";
    el.onloadedmetadata = () => finish({ duration: el.duration, height: el.videoHeight });
    el.onerror = () => finish(null);
    el.src = src;
  });
}

/**
 * True for an H.264 MP4 at 1080p or below and a sensible bitrate. Those can go up exactly as
 * exported, with no re-encoding, no quality loss and no size limit from the browser.
 */
export async function isWebReadyMp4(file: File): Promise<boolean> {
  if (!/\.mp4$/i.test(file.name)) return false;
  // The codec name sits in the header, at the start or the end of the file.
  const parts = [file.slice(0, SCAN_BYTES), file.slice(Math.max(0, file.size - SCAN_BYTES))];
  const text = (await Promise.all(parts.map(async (p) => new TextDecoder("latin1").decode(await p.arrayBuffer())))).join("");
  if (!text.includes("avc1") || /hvc1|hev1|av01/.test(text)) return false;
  const meta = await readMeta(file);
  if (!meta || !(meta.duration > 0) || meta.height === 0) return false;
  return meta.height <= MAX_HEIGHT && (file.size * 8) / meta.duration <= MAX_BITS_PER_SECOND;
}
