"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

const HOLD_MS = 1_000;

/** Runs only after being held for a second, by pointer or by Space/Enter, so a stray tap does nothing. */
export function HoldButton({
  label,
  holdingLabel,
  disabled,
  onHeld,
  className,
}: {
  label: string;
  holdingLabel: string;
  disabled?: boolean;
  onHeld: () => void;
  className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const stop = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  };
  const start = () => {
    if (disabled || timer.current !== undefined) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      stop();
      onHeld();
    }, HOLD_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "relative min-h-14 w-full touch-none select-none overflow-hidden rounded-lg border border-[var(--sh-red)] bg-[var(--sh-red-deep)] px-5 text-base font-bold text-[var(--sh-on-red)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sh-cream)] disabled:opacity-45",
        className,
      )}
      onPointerDown={(e) => {
        if (e.button === 0) start();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== " " && e.key !== "Enter") return;
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={stop}
      onBlur={stop}
    >
      <span
        aria-hidden
        className="absolute inset-0 origin-left bg-[var(--sh-red)]"
        style={{
          transform: `scaleX(${holding ? 1 : 0})`,
          transition: `transform ${holding ? HOLD_MS : 180}ms linear`,
        }}
      />
      <span className="relative">{holding ? holdingLabel : label}</span>
    </button>
  );
}
