"use client";

import type { SupabaseClient } from "@supabase/supabase-js";

import { withTimeout } from "@/lib/supabase/connectivity";
import type { Database } from "@/lib/supabase/database.types";
import { getSupabaseConfig } from "@/lib/supabase/env";

/** Supabase requires exactly this size for every piece but the last. */
const CHUNK = 6 * 1024 * 1024;
const MAX_TRIES = 8;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

class UploadRefusedError extends Error {}

function refusal(status: number, body: string): Error {
  if (status === 413 || /maximum allowed size|too large/i.test(body)) {
    return new UploadRefusedError(
      "This clip is bigger than your Supabase storage limit. The free plan stops at 50 MB per file. On Pro, raise the limit under Storage → Settings.",
    );
  }
  if (status === 401 || status === 403) {
    return new UploadRefusedError("Supabase didn’t accept this upload. Refresh the page, enter the passcode and try again.");
  }
  const text = `Upload failed (${status}). ${body.slice(0, 160)}`;
  return status >= 400 && status < 500 && status !== 409 && status !== 423 && status !== 429
    ? new UploadRefusedError(text)
    : new Error(text);
}

/**
 * Uploads in pieces and carries on from the last one after a dropped connection (tus protocol),
 * so a full-length clip doesn't start over at 90%.
 */
export async function uploadResumable(
  client: SupabaseClient<Database>,
  target: { bucket: string; path: string; contentType: string },
  blob: Blob,
  onProgress: (ratio: number) => void,
): Promise<void> {
  const { url, anonKey } = getSupabaseConfig();
  const headers = async (): Promise<Record<string, string>> => {
    const { data } = await client.auth.getSession();
    return {
      Authorization: `Bearer ${data.session?.access_token ?? anonKey}`,
      apikey: anonKey,
      "Tus-Resumable": "1.0.0",
    };
  };

  const created = await fetch(`${url}/storage/v1/upload/resumable`, {
    method: "POST",
    headers: {
      ...(await headers()),
      "x-upsert": "true",
      "Upload-Length": String(blob.size),
      "Upload-Metadata": Object.entries({
        bucketName: target.bucket,
        objectName: target.path,
        contentType: target.contentType,
        cacheControl: "31536000",
      })
        .map(([k, v]) => `${k} ${base64(v)}`)
        .join(","),
    },
  });
  if (!created.ok) throw refusal(created.status, await created.text().catch(() => ""));
  const location = created.headers.get("Location");
  if (!location) throw new Error("Supabase did not return an upload address.");
  const uploadUrl = new URL(location, url).toString();

  let offset = 0;
  let tries = 0;
  while (offset < blob.size) {
    try {
      const res = await withTimeout(
        fetch(uploadUrl, {
          method: "PATCH",
          headers: {
            ...(await headers()),
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": String(offset),
          },
          body: blob.slice(offset, offset + CHUNK),
        }),
        120_000,
      );
      if (!res.ok) throw refusal(res.status, await res.text().catch(() => ""));
      offset = Number(res.headers.get("Upload-Offset") ?? offset + CHUNK);
      tries = 0;
      onProgress(Math.min(1, offset / blob.size));
    } catch (e) {
      if (e instanceof UploadRefusedError || ++tries >= MAX_TRIES) throw e;
      await wait(Math.min(15_000, 1_000 * 2 ** tries));
      // Ask how much arrived, in case the piece landed but its reply was lost.
      const head = await fetch(uploadUrl, { method: "HEAD", headers: await headers() }).catch(() => null);
      const confirmed = Number(head?.headers.get("Upload-Offset") ?? Number.NaN);
      if (head?.ok && Number.isFinite(confirmed)) offset = confirmed;
    }
  }
}
