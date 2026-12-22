import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { GATE_COOKIE_NAME, isValidGateCookie } from "@/lib/gate/gate-auth";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role-client";

/** Matches the gate cookie's lifetime; renewed each time an operator page opens. */
const STAFF_SESSION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Marks the caller's Supabase session as staff, so the database accepts its writes.
 * Needs both the passcode cookie and a valid Supabase access token.
 */
export async function POST(req: Request) {
  const jar = await cookies();
  if (!isValidGateCookie(jar.get(GATE_COOKIE_NAME)?.value)) {
    return NextResponse.json({ ok: false, error: "Enter the passcode first." }, { status: 401 });
  }

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return NextResponse.json({ ok: false, error: "Missing session." }, { status: 401 });
  }

  const client = createSupabaseServiceRoleClient();
  if (!client) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY is not set on the server." },
      { status: 503 },
    );
  }

  const { data, error: userError } = await client.auth.getUser(token);
  if (userError || !data.user) {
    return NextResponse.json({ ok: false, error: "Session expired. Refresh the page." }, { status: 401 });
  }

  const { error } = await client.from("staff_sessions").upsert({
    user_id: data.user.id,
    expires_at: new Date(Date.now() + STAFF_SESSION_MS).toISOString(),
  });
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
