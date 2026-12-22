"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { ensureStaffSession } from "@/lib/staff/ensure-staff-session";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Confirms admin access before any operator page loads its data. Guest /join pages skip it. */
export function StaffSessionGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isGuest = pathname === "/join" || pathname.startsWith("/join/");
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const skip = isGuest || !supabase;
  const [settled, setSettled] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (skip || !supabase) return;
    let cancelled = false;
    void ensureStaffSession(supabase).then((result) => {
      if (cancelled) return;
      setWarning(result.ok ? null : result.message);
      setSettled(true);
    });
    return () => {
      cancelled = true;
    };
  }, [skip, supabase]);

  if (skip) return <>{children}</>;
  if (!settled) {
    return (
      <p role="status" className="p-6 text-sm text-white/70">
        Checking admin access…
      </p>
    );
  }
  return (
    <>
      {warning ? (
        <p role="alert" className="bg-red-900 px-4 py-2 text-center text-sm text-white">
          Admin access isn’t confirmed, so changes may not save. {warning}
        </p>
      ) : null}
      {children}
    </>
  );
}
