import { describe, expect, it } from "vitest";

import { autopilotStep } from "./autopilot";
import { offlineClipEnded, offlinePick, offlineTick, type OfflineBeat, type OfflineShow } from "./offline-show";
import { checkStoryPaths, type PathBeat } from "./story-paths";

const beat = (id: string, a: string | null, b: string | null): OfflineBeat => ({
  id,
  node_key: id,
  is_ending: a === null,
  question: a === null ? null : "Which way?",
  option_a_next_node_key: a,
  option_b_next_node_key: b,
  vote_duration_seconds: 30,
});
const beats = [beat("open", "left", "right"), beat("left", null, null), beat("right", null, null)];
const start: OfflineShow = {
  status: "playing",
  beatId: "open",
  commandId: "c1",
  since: 0,
  voteEndsAt: null,
  winner: null,
  winnerSource: null,
  counted: null,
};
const deps = (now: number, random = 0.9) => ({ now, newId: () => "c2", random: () => random });

describe("offline show", () => {
  it("runs from a clip to the end with nobody touching it", () => {
    let s = offlineClipEnded(start, beats, 1_000);
    expect(s.status).toBe("voting_open");
    expect(offlineTick(s, beats, deps(30_999))).toBe(s);
    s = offlineTick(s, beats, deps(31_000));
    expect(s.status).toBe("voting_closed");
    s = offlineTick(s, beats, deps(41_000));
    expect(s.winner).toBe("B");
    expect(s.winnerSource).toBe("coin");
    s = offlineTick(s, beats, deps(52_000));
    expect(s.status).toBe("playing");
    expect(s.beatId).toBe("right");
    expect(s.commandId).toBe("c2");
    expect(offlineClipEnded(s, beats, 60_000).status).toBe("ended");
  });
  it("plays the choice the operator makes", () => {
    const s = offlinePick(offlineClipEnded(start, beats, 0), "A", 5_000);
    expect(offlineTick(s, beats, deps(12_000)).beatId).toBe("left");
    expect(offlinePick(start, "A", 0)).toBe(start);
  });
  it("uses votes already counted before the drop", () => {
    const s = offlineTick({ ...start, status: "voting_closed", counted: "A" }, beats, deps(3_000));
    expect(s.winner).toBe("A");
    expect(s.winnerSource).toBe("vote");
  });
});

describe("autopilot on a tie", () => {
  it("leaves longer for the operator to choose, unless they already have", () => {
    const tie = autopilotStep({ status: "voting_closed", winner: null, tied: true, blocked: false });
    const forced = autopilotStep({ status: "voting_closed", winner: "A", tied: true, blocked: false });
    expect(tie?.delayMs).toBe(6_000);
    expect(forced?.delayMs).toBe(3_000);
  });
});

describe("story paths", () => {
  const p = (key: string, a: string | null, b: string | null, sort: number): PathBeat => ({
    ...beat(key, a, b),
    title: key,
    video_url: "/videos/x.mp4",
    option_a_label: a,
    option_b_label: b,
    sort_order: sort,
  });
  it("counts every route when branches share later clips", () => {
    const r = checkStoryPaths([p("1", "2", "3", 0), p("2", "4", "5", 1), p("3", "4", "5", 2), p("4", null, null, 3), p("5", null, null, 4)]);
    expect(r.problems.length).toBe(0);
    expect(r.paths).toBe(4);
    expect(r.endings).toBe(2);
  });
  it("finds dead ends, loops and missing clips", () => {
    expect(checkStoryPaths([p("1", "2", "gone", 0), p("2", null, null, 1)]).problems.length).toBe(1);
    expect(checkStoryPaths([p("1", "2", "2", 0), p("2", "1", "1", 1)]).problems.length).toBe(1);
    expect(checkStoryPaths([{ ...p("1", null, null, 0), video_url: "" }]).problems.length).toBe(1);
  });
});
