import { describe, expect, it } from "vitest";

import {
  autoStartDue,
  checkPreshow,
  emptyPreshow,
  formatLength,
  formatTimeOfDay,
  hasPreshow,
  msUntil,
  parsePreshow,
  preshowClips,
  preshowOff,
  preshowReset,
  preshowStage,
  toPreshowJson,
  totalSeconds,
  type PreshowClip,
} from "@/lib/showtime/preshow";

const clip = (id: string, durationSec: number | null = 60): PreshowClip => ({
  id,
  label: id,
  kind: "ad",
  url: `https://cdn.test/${id}.mp4`,
  durationSec,
});
const at = (h: number, m: number, s = 0) => new Date(2026, 11, 22, h, m, s);

describe("parsePreshow", () => {
  it("round-trips what the builder saves", () => {
    const p = { ...emptyPreshow(), clips: [clip("a"), clip("b", null)], filler: clip("loop"), opening: [clip("logo")] };
    expect(parsePreshow(toPreshowJson(p))).toEqual(p);
  });
  it("survives missing and damaged data", () => {
    expect(hasPreshow(parsePreshow(null))).toBe(false);
    expect(hasPreshow(parsePreshow(undefined))).toBe(false);
    const p = parsePreshow({ clips: [null, { url: "" }, { url: "x.mp4", kind: "toString" }], startTime: "99:99" });
    expect(p.clips).toEqual([{ id: "x.mp4", label: "Untitled clip", kind: "promo", url: "x.mp4", durationSec: null }]);
    expect(p.startTime).toBe("");
  });
});

describe("scheduled start", () => {
  it("fires from the set time, but not long after it", () => {
    expect(autoStartDue("18:45", at(18, 44, 59))).toBe(false);
    expect(autoStartDue("18:45", at(18, 45))).toBe(true);
    expect(autoStartDue("18:45", at(18, 59))).toBe(true);
    expect(autoStartDue("18:45", at(19, 1))).toBe(false);
    expect(autoStartDue("", at(18, 45))).toBe(false);
  });
  it("counts down to show time", () => {
    expect(msUntil("19:00", at(18, 47, 20))).toBe(760_000);
    expect(formatLength(760)).toBe("12:40");
    expect(formatTimeOfDay("18:45")).toBe("6:45 PM");
    expect(formatTimeOfDay("00:05")).toBe("12:05 AM");
  });
});

describe("stage", () => {
  it("only counts before the film, and is off without the new columns", () => {
    expect(preshowStage({ status: "ready", preshow_stage: "running" })).toBe("running");
    expect(preshowStage({ status: "playing", preshow_stage: "opening" })).toBe("off");
    expect(preshowStage({ status: "ready" })).toBe("off");
  });
  it("never writes columns an older database doesn't have", () => {
    expect(preshowOff({})).toEqual({});
    expect(preshowReset({})).toEqual({});
    expect(preshowReset({ preshow_stage: "opening" })).toEqual({ preshow_stage: "off", preshow_held: false, preshow_auto: true });
  });
});

describe("checkPreshow", () => {
  it("says nothing for shows without one", () => {
    expect(checkPreshow(emptyPreshow(), true)).toBeNull();
  });
  it("warns when there is nothing to cover a late dinner", () => {
    expect(checkPreshow({ ...emptyPreshow(), clips: [clip("a")] }, true)?.level).toBe("warn");
    const ok = checkPreshow({ ...emptyPreshow(), clips: [clip("a"), clip("b", null)], filler: clip("l"), opening: [clip("o")] }, true);
    expect(ok).toEqual({ level: "ok", detail: "2 clips, at least 1:00. Starts by itself at 6:45 PM." });
  });
});

it("saves every clip on the projector and adds up lengths", () => {
  const p = { ...emptyPreshow(), clips: [clip("a")], filler: clip("l"), opening: [clip("o")] };
  expect(preshowClips(p).map((c) => c.id)).toEqual(["o", "a", "l"]);
  expect(totalSeconds([clip("a", 30), clip("b", null)])).toEqual({ seconds: 30, exact: false });
});
