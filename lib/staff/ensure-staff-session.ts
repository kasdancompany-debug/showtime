"use client";

import type { SupabaseClient } from "@supabase/supabase-js";

import { tryEnsureAnonymousSession } from "@/lib/join/supabase-room";
import type { Database } from "@/lib/supabase/database.types";

export type StaffSessionResult = { ok: true } | { ok: false; message: string };

/** Gives this browser database write access, provided it has already passed the /gate passcode. */
export async function ensureStaffSession(client: SupabaseClient<Database>): Promise<StaffSessionResult> {
  const anon = await tryEnsureAnonymousSession(client);
  if (!anon.ok) return { ok: false, message: anon.message };

  try {
    const res = await fetch("/api/staff/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${anon.session.access_token}` },
    });
    // Without the passcode cookie, proxy.ts redirects to the /gate page, which is HTML.
    if (!res.headers.get("content-type")?.includes("application/json")) {
      return { ok: false, message: "Enter the passcode on this device first." };
    }
    const body = (await res.json()) as { ok?: boolean; error?: string };
    return body.ok ? { ok: true } : { ok: false, message: body.error ?? "Could not confirm admin access." };
  } catch {
    return { ok: false, message: "Could not reach the server to confirm admin access." };
  }
}
