import { describe, expect, it } from "vitest";

import { startWatch, watchClip, type WatchInput } from "./clip-watchdog";

function run(seconds: number, input: (s: number) => Partial<WatchInput>) {
  let state = startWatch(0);
  const actions: string[] = [];
  for (let s = 1; s <= seconds; s++) {
    const r = watchClip(state, { now: s * 1000, time: 0, failed: false, halted: false, maySkip: true, ...input(s) });
    state = r.state;
    if (r.action !== "none") actions.push(`${s}:${r.action}`);
    if (r.action === "skip") break;
  }
  return actions;
}

describe("watchClip", () => {
  it("leaves a clip that is playing alone", () => {
    expect(run(60, (s) => ({ time: s }))).toEqual([]);
  });
  it("gives a broken clip four tries, then moves the show on", () => {
    expect(run(60, () => ({ failed: true }))).toEqual(["3:reload", "6:reload", "9:other_source", "12:other_source", "15:skip"]);
  });
  it("never skips when someone is running the show by hand", () => {
    expect(run(120, () => ({ failed: true, maySkip: false })).some((a) => a.endsWith("skip"))).toBe(false);
  });
  it("presses play again after an unexpected pause", () => {
    expect(run(20, (s) => (s < 5 ? { time: s } : s < 8 ? { time: 5, halted: true } : { time: s }))).toEqual(["7:resume", "13:recovered"]);
  });
  it("is patient with a slow connection", () => {
    expect(run(20, () => ({ time: 4 }))).toEqual(["13:reload"]);
  });
});
