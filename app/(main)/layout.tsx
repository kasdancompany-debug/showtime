import type { ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { StaffSessionGate } from "@/components/layout/staff-session-gate";

export default function MainAppLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell>
      <StaffSessionGate>{children}</StaffSessionGate>
    </AppShell>
  );
}
