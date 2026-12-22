import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/** Fails instead of hanging: weak Wi-Fi can leave a request open for a minute. */
export function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** True if the live room server answers at all, even with an error. */
export async function isRoomReachable(client: SupabaseClient<Database>): Promise<boolean> {
  try {
    const { status } = await withTimeout(client.rpc("showtime_now"), 4_000);
    return status > 0;
  } catch {
    return false;
  }
}
