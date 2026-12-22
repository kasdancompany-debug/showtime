"use client";

import { useCrashRecovery } from "@/hooks/use-crash-recovery";

/** The big screen stays black while it recovers. The clip then carries on from where it was. */
export default function ScreenError({ reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  useCrashRecovery(reset);
  return <div className="fixed inset-0 bg-black" />;
}
