import { describe, expect, it } from "vitest";

import { autopilotStep } from "./autopilot";
import { extendDeadline, normalizeVoteSeconds } from "./vote-timer";

describe("vote timer", () => {
  it("falls back to 30 seconds and clamps odd values", () => {
    expect(normalizeVoteSeconds(undefined)).toBe(30);
    expect(normalizeVoteSeconds(Number.NaN)).toBe(30);
    expect(normalizeVoteSeconds(1)).toBe(5);
    expect(normalizeVoteSeconds(9999)).toBe(600);
  });

  it("extends from the deadline, or from now once it has passed", () => {
    const now = Date.parse("2027-01-01T00:00:00.000Z");
    expect(extendDeadline("2027-01-01T00:00:10.000Z", now, 15)).toBe("2027-01-01T00:00:25.000Z");
    expect(extendDeadline("2026-12-31T23:59:00.000Z", now, 15)).toBe("2027-01-01T00:00:15.000Z");
    expect(extendDeadline(null, now, 15)).toBe("2027-01-01T00:00:15.000Z");
  });
});

describe("autopilot", () => {
  const base = { winner: null, blocked: false } as const;
  it("moves the show on between clips", () => {
    expect(autopilotStep({ ...base, status: "video_ended" })).not.toBeNull();
    expect(autopilotStep({ ...base, status: "voting_closed" })).not.toBeNull();
    expect(autopilotStep({ ...base, status: "winner_revealed", winner: "A" })).not.toBeNull();
  });
  it("never starts, interrupts or resets a show", () => {
    for (const status of ["setup", "ready", "playing", "paused", "voting_open", "ended"] as const) {
      expect(autopilotStep({ ...base, status })).toBeNull();
    }
  });
  it("waits for the operator when the next step is blocked", () => {
    expect(autopilotStep({ ...base, status: "video_ended", blocked: true })).toBeNull();
  });
});
