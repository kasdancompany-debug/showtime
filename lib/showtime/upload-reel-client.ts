"use client";

import { tryEnsureAnonymousSession } from "@/lib/join/supabase-room";
import { uploadResumable } from "@/lib/showtime/resumable-upload";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Same bucket already used for poster/thumbnail uploads (lib/showtime/upload-poster-client.ts). */
const BUCKET = "showtime-media";

/** Upload a web-ready MP4 blob to Supabase Storage and return its public URL. */
export async function uploadReelVideo(
  blob: Blob,
  filename: string,
  onProgress: (ratio: number) => void,
): Promise<string> {
  const supabase = createSupabaseBrowserClient();
  if (!supabase) {
    throw new Error("Supabase is not configured — cannot upload to storage.");
  }
  const anon = await tryEnsureAnonymousSession(supabase);
  if (!anon.ok) throw new Error(anon.message);

  const path = `reels/${Date.now()}-${filename}`;
  await uploadResumable(supabase, { bucket: BUCKET, path, contentType: "video/mp4" }, blob, onProgress);
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  if (!data.publicUrl) throw new Error("Could not get a public URL for the uploaded reel.");
  return data.publicUrl;
}
