"use client";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

let offsetMs = 0;
let synced: Promise<void> | null = null;

/** Database time as this device sees it, so a laptop with a wrong clock can't cut a vote short. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** Measures the offset once per page load. On failure, the device clock is used. */
export function syncServerClock(client: SupabaseClient<Database>): Promise<void> {
  synced ??= (async () => {
    try {
      const sentAt = Date.now();
      const { data, error } = await client.rpc("showtime_now");
      const receivedAt = Date.now();
      const server = typeof data === "string" ? Date.parse(data) : Number.NaN;
      if (error || !Number.isFinite(server)) throw error ?? new Error("Unreadable server time");
      offsetMs = server - (sentAt + receivedAt) / 2;
    } catch {
      synced = null;
    }
  })();
  return synced;
}
