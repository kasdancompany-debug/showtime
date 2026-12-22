"use client";

import { useCrashRecovery } from "@/hooks/use-crash-recovery";

/** Last resort, when the page frame itself fails. It can't use the site's styles. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  useCrashRecovery(reset);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", background: "#0B0B0B" }} />
    </html>
  );
}
