"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ScreenHealth } from "@/hooks/use-screen-presence-from-sync";
import { broadcastEventSync } from "@/lib/realtime/event-sync";
import { runPracticeVote } from "@/lib/showtime/practice-vote";
import { checkStoryPaths } from "@/lib/showtime/story-paths";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { withTimeout } from "@/lib/supabase/connectivity";
import type { StoryNodeRow } from "@/lib/supabase/event-room";

type Result = { name: string; level: "ok" | "warn" | "fail"; detail: string };

const ICON = {
  ok: <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-label="Ready" />,
  warn: <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-label="Check this" />,
  fail: <XCircle className="mt-0.5 size-4 shrink-0 text-red-400" aria-label="Fix this" />,
};

/** Afternoon-of check: everything the show depends on, tested for real, in plain words. */
export function ReadyCheck({
  eventId,
  nodes,
  joinUrl,
  screen,
  canPlaySound,
  preshow,
}: {
  eventId: string;
  nodes: StoryNodeRow[];
  joinUrl: string;
  /** Latest report from the projector, or null when it isn't connected. */
  screen: ScreenHealth | null;
  /** Off once the show starts, so nobody hears a test tone over the film. */
  canPlaySound: boolean;
  /** The pre-show's own result, or null when the show has none. */
  preshow: { level: "ok" | "warn"; detail: string } | null;
}) {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [checkedAt, setCheckedAt] = useState("");
  const [sounded, setSounded] = useState(false);
  const latestScreen = useRef(screen);
  useEffect(() => {
    latestScreen.current = screen;
  }, [screen]);

  const run = async () => {
    if (!supabase) return;
    setRunning(true);
    setResults([]);
    const add = (r: Result) => setResults((prev) => [...(prev ?? []), r]);

    try {
      const started = Date.now();
      const { status } = await withTimeout(supabase.rpc("showtime_now"), 8_000);
      const ms = Date.now() - started;
      if (status === 0) throw new Error("offline");
      add(
        ms > 1_500
          ? { name: "Internet", level: "warn", detail: "Connected, but slow. Have your hotspot ready." }
          : { name: "Internet", level: "ok", detail: "Connected and quick." },
      );
    } catch {
      add({ name: "Internet", level: "fail", detail: "Can’t reach the show server. Check the Wi-Fi or use your hotspot." });
    }

    const story = checkStoryPaths(nodes);
    add(
      story.problems.length
        ? { name: "Story", level: "fail", detail: story.problems.join(" ") }
        : {
            name: "Story",
            level: "ok",
            detail:
              story.paths === 1
                ? "One route, and it reaches the ending."
                : `All ${story.paths} routes through the story reach an ending.`,
          },
    );

    if (preshow) add({ name: "Pre-show", ...preshow });

    const s = latestScreen.current;
    if (!s) {
      add({ name: "Big screen", level: "fail", detail: "Not connected. Open the big screen on the projector computer." });
    } else {
      add(
        s.fault
          ? { name: "Big screen", level: "fail", detail: s.fault }
          : !s.staff
          ? { name: "Big screen", level: "fail", detail: "Enter your passcode once on the projector computer, then reload the big screen." }
          : !s.fullscreen
            ? { name: "Big screen", level: "warn", detail: "Connected, but not fullscreen. Click Fullscreen on it." }
            : { name: "Big screen", level: "ok", detail: "Connected and fullscreen." },
      );
      add(
        s.reelsTotal > 0 && s.reelsReady >= s.reelsTotal
          ? { name: "Clips", level: "ok", detail: `All ${s.reelsTotal} clips are saved on the projector computer and open correctly.` }
          : {
              name: "Clips",
              level: "fail",
              detail: `${s.reelsReady} of ${s.reelsTotal} clips saved. Wait a few minutes. If it stays there, one clip is missing or won’t open.`,
            },
      );
      add(
        s.sound
          ? { name: "Sound", level: "ok", detail: "Switched on. Play the test sound to hear it in the room." }
          : { name: "Sound", level: "warn", detail: "Off until someone clicks the big screen once." },
      );
    }

    try {
      const link = new URL(joinUrl);
      if (link.protocol !== "https:") throw new Error("The join link isn’t secure, so phones may refuse it.");
      if (link.origin !== window.location.origin) throw new Error("The QR code points to a different site from this one.");
      const res = await withTimeout(fetch(joinUrl, { cache: "no-store", credentials: "omit" }), 8_000);
      if (!res.ok) throw new Error("The page behind the QR code didn’t load.");
      add({ name: "Join link", level: "ok", detail: "The QR code opens the right page." });
    } catch (e) {
      add({
        name: "Join link",
        level: "fail",
        detail: e instanceof Error && !(e instanceof TypeError) ? e.message : "The page behind the QR code didn’t load.",
      });
    }

    try {
      await withTimeout(runPracticeVote(supabase), 60_000);
      add({ name: "Voting", level: "ok", detail: "Three practice phones joined and voted once each, and the right side won." });
    } catch (e) {
      add({ name: "Voting", level: "fail", detail: e instanceof Error ? e.message : "The practice vote failed." });
    }

    setCheckedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    setRunning(false);
  };

  const fails = results?.filter((r) => r.level === "fail").length ?? 0;
  const warns = results?.filter((r) => r.level === "warn").length ?? 0;

  return (
    <section
      aria-label="Ready for tonight"
      className="mx-3 mt-3 shrink-0 rounded-xl border border-[var(--host-divider)] bg-black/25 p-3 md:mx-4 md:p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[var(--kc-cream)]">Ready for tonight?</h2>
          <p className="text-xs text-[var(--kc-cream-dim)]" role="status">
            {running
              ? "Checking…"
              : !results
                ? "Tests the clips, big screen, story and voting. Takes about 15 seconds."
                : fails
                  ? `Not yet. ${fails} ${fails === 1 ? "thing needs" : "things need"} fixing.`
                  : warns
                    ? `Nearly. ${warns} ${warns === 1 ? "thing" : "things"} to look at.`
                    : `Ready. Everything passed at ${checkedAt}.`}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-lg"
          disabled={!screen || !supabase || !canPlaySound}
          onClick={() => {
            if (!supabase) return;
            void broadcastEventSync(supabase, eventId, { type: "sound_test", sentAt: Date.now() });
            setSounded(true);
          }}
        >
          Play test sound
        </Button>
        <Button type="button" size="sm" className="rounded-lg" disabled={running} onClick={() => void run()}>
          {running ? <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden /> : null}
          {results ? "Check again" : "Run the check"}
        </Button>
      </div>
      {sounded ? (
        <p className="mt-2 text-xs text-[var(--kc-cream-dim)]">
          You should hear three notes from the speakers. If not, click Fullscreen on the big screen and check its volume.
        </p>
      ) : null}
      {results?.length ? (
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {results.map((r) => (
            <li key={r.name} className="flex gap-2 text-sm text-[var(--kc-cream)]">
              {ICON[r.level]}
              <span>
                <span className="font-semibold">{r.name}.</span>{" "}
                <span className="text-[var(--kc-cream-dim)]">{r.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
