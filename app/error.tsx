"use client";

import { useCrashRecovery } from "@/hooks/use-crash-recovery";

export default function PageError({ reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  useCrashRecovery(reset);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-[var(--sh-black)] px-6 text-center text-[var(--sh-cream)]">
      <h1 className="sh-display text-[clamp(2.25rem,9vw,4.5rem)]">
        One moment<span className="sh-accent">.</span>
      </h1>
      <p className="max-w-sm text-base text-[var(--sh-cream-dim)]">This page hit a snag and is reopening by itself.</p>
      <button type="button" className="sh-btn sh-btn--red" onClick={() => window.location.reload()}>
        Reopen now
      </button>
    </div>
  );
}
