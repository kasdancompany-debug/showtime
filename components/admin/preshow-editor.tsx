"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Eye, GripVertical, Plus, Trash2 } from "lucide-react";

import { ReelTranscodeUploadZone } from "@/components/admin/reel-transcode-upload-zone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  emptyPreshow,
  formatLength,
  hasPlaylist,
  hasPreshow,
  msUntil,
  parsePreshow,
  PRESHOW_KINDS,
  totalSeconds,
  type Preshow,
  type PreshowClip,
  type PreshowKind,
} from "@/lib/showtime/preshow";
import { isMissingPreshowColumn, savePreshow } from "@/lib/showtime/preshow-steps";
import { labelFromUrl, type VideoLibraryEntry } from "@/lib/showtime/video-library";
import { normalizeShowtimeVideoUrlInput, resolveStoryVideoUrl } from "@/lib/showtime/video-url";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getExperienceById, listExperiences, type ExperienceRow } from "@/lib/supabase/experiences";
import { getEventById } from "@/lib/supabase/event-room";
import { friendlySupabaseError } from "@/lib/supabase/operator-errors";
import { cn } from "@/lib/utils";

const SAVE_DELAY_MS = 700;
const field = "h-8 rounded-md border border-input bg-black/30 px-2 text-sm";

function newId(): string {
  return crypto.randomUUID();
}

/** Opens the file just far enough to learn its length. */
function readDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const src = resolveStoryVideoUrl(url, window.location.origin);
    if (!src) return resolve(null);
    const el = document.createElement("video");
    const finish = (seconds: number | null) => {
      window.clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      resolve(seconds);
    };
    const timer = window.setTimeout(() => finish(null), 15_000);
    el.preload = "metadata";
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration * 10) / 10 : null);
    el.onerror = () => finish(null);
    el.src = src;
  });
}

/** Upload a file, or use one already in the reel library. */
function AddClip({ library, onAdd, label }: { library: VideoLibraryEntry[]; onAdd: (url: string, name?: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const add = (url: string, name?: string) => {
    onAdd(url, name);
    setLink("");
    setOpen(false);
  };
  if (!open) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="mr-1 size-3.5" aria-hidden />
        {label}
      </Button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-border bg-black/20 p-2.5">
      <ReelTranscodeUploadZone disabled={false} onUploaded={(url) => add(url)} />
      {library.length ? (
        <select className={cn(field, "w-full")} aria-label="Use a clip from the reel library" value="" onChange={(e) => {
          const entry = library.find((x) => x.id === e.target.value);
          if (entry) add(entry.url, entry.label);
        }}>
          <option value="">Or pick from the reel library…</option>
          {library.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
      ) : null}
      <div className="flex gap-1.5">
        <Input className="h-8 min-w-0 text-sm" aria-label="Video link" placeholder="Or paste a video link" value={link} onChange={(e) => setLink(e.target.value)} />
        <Button type="button" size="sm" className="h-8" onClick={() => {
          const url = normalizeShowtimeVideoUrlInput(link);
          if (resolveStoryVideoUrl(url, window.location.origin)) add(url);
        }}>
          Add
        </Button>
      </div>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}

function ClipRow({
  clip,
  index,
  count,
  showKind,
  onChange,
  onMove,
  onRemove,
}: {
  clip: PreshowClip;
  index: number;
  count: number;
  showKind: boolean;
  onChange: (patch: Partial<PreshowClip>) => void;
  onMove?: (to: number) => void;
  onRemove: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const src = resolveStoryVideoUrl(clip.url, window.location.origin);
  return (
    <div className="rounded-lg border border-border bg-card p-2">
      <div className="flex items-center gap-1.5">
        {onMove ? <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden /> : null}
        <Input className="h-8 min-w-0 flex-1 text-sm" aria-label="Clip name" value={clip.label} onChange={(e) => onChange({ label: e.target.value })} />
        <span className={cn("shrink-0 text-xs tabular-nums", clip.durationSec ? "text-muted-foreground" : "text-[var(--sh-gold)]")}>
          {clip.durationSec ? formatLength(clip.durationSec) : "?:??"}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {showKind ? (
          <select className={cn(field, "mr-auto h-7 text-xs")} aria-label="Kind of clip" value={clip.kind} onChange={(e) => onChange({ kind: e.target.value as PreshowKind })}>
            {Object.entries(PRESHOW_KINDS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        ) : (
          <span className="mr-auto" />
        )}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Preview ${clip.label}`} aria-pressed={preview} onClick={() => setPreview((v) => !v)}>
          <Eye aria-hidden />
        </Button>
        {onMove ? (
          <>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${clip.label} up`} disabled={index === 0} onClick={() => onMove(index - 1)}>
              <ArrowUp aria-hidden />
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${clip.label} down`} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
              <ArrowDown aria-hidden />
            </Button>
          </>
        ) : null}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${clip.label}`} onClick={onRemove}>
          <Trash2 aria-hidden />
        </Button>
      </div>
      {preview && src ? <video className="mt-2 w-full rounded bg-black" src={src} controls playsInline preload="metadata" /> : null}
    </div>
  );
}

function ClipList({ clips, showKind, onChange }: { clips: PreshowClip[]; showKind: boolean; onChange: (clips: PreshowClip[]) => void }) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = [...clips];
    const [clip] = next.splice(from, 1);
    if (clip) next.splice(to, 0, clip);
    onChange(next);
  };
  return (
    <ol className="space-y-1.5">
      {clips.map((clip, i) => (
        <li
          key={clip.id}
          draggable
          onDragStart={(e) => {
            // Dragging inside the name box selects its text instead.
            if ((e.target as HTMLElement).closest("input,select,video")) return e.preventDefault();
            e.dataTransfer.effectAllowed = "move";
            setDragging(i);
          }}
          onDragOver={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            setOver(i);
          }}
          onDrop={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            move(dragging, i);
          }}
          onDragEnd={() => {
            setDragging(null);
            setOver(null);
          }}
          className={cn("rounded-lg", dragging === i && "opacity-40", dragging !== null && over === i && dragging !== i && "ring-2 ring-[var(--sh-red)]")}
        >
          <ClipRow
            clip={clip}
            index={i}
            count={clips.length}
            showKind={showKind}
            onChange={(patch) => onChange(clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)))}
            onMove={(to) => move(i, to)}
            onRemove={() => onChange(clips.filter((c) => c.id !== clip.id))}
          />
        </li>
      ))}
    </ol>
  );
}

function Section({ step, title, summary, children }: { step: number; title: string; summary: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border border-border bg-card/60" data-preshow-section={title}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--sh-red)] text-[11px] font-bold text-[var(--sh-on-red)]">{step}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t border-border p-3">{children}</div>
    </details>
  );
}

/**
 * The two parts of the night before the film. Saves by itself, and updates any room made from this
 * show that is still in the lobby.
 */
export function PreshowEditor({ experienceId, eventId, library }: { experienceId: string | null; eventId: string | null; library: VideoLibraryEntry[] }) {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [preshow, setPreshow] = useState<Preshow | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [others, setOthers] = useState<ExperienceRow[]>([]);

  useEffect(() => {
    if (!supabase || (!experienceId && !eventId)) return;
    let cancelled = false;
    void (async () => {
      try {
        const row = experienceId ? await getExperienceById(supabase, experienceId) : await getEventById(supabase, eventId ?? "");
        if (cancelled || !row) return;
        if (row.preshow === undefined) {
          setError("Run the pre-show database update in Supabase first (20261222190000_preshow.sql), then reload this page.");
          return;
        }
        setPreshow(row.preshow ? parsePreshow(row.preshow) : emptyPreshow());
        const all = await listExperiences(supabase);
        if (!cancelled) setOthers(all.filter((e) => e.id !== experienceId && hasPreshow(parsePreshow(e.preshow))));
      } catch (e) {
        if (!cancelled) setError(friendlySupabaseError(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, experienceId, eventId]);

  /* Saves shortly after the last change, one save at a time, and at once when leaving the page. */
  const pending = useRef<Preshow | null>(null);
  const saving = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (saving.current || !supabase) return;
    saving.current = true;
    try {
      while (pending.current) {
        const next = pending.current;
        pending.current = null;
        setStatus("saving");
        try {
          await savePreshow(supabase, { experienceId, eventId }, next);
          setError(null);
          setStatus("saved");
        } catch (e) {
          pending.current ??= next;
          setStatus("idle");
          setError(
            isMissingPreshowColumn(e)
              ? "Run the pre-show database update in Supabase first (20261222190000_preshow.sql)."
              : e instanceof Error && e.message.includes("passcode")
                ? e.message
                : `Not saved. ${friendlySupabaseError(e)}`,
          );
          return;
        }
      }
    } finally {
      saving.current = false;
    }
  }, [supabase, experienceId, eventId]);
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!pending.current && !saving.current) return;
      void flushRef.current();
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void flushRef.current();
    };
  }, []);

  const latest = useRef(preshow);
  useEffect(() => {
    latest.current = preshow;
  }, [preshow]);
  const change = useCallback((edit: (p: Preshow) => Preshow) => {
    const before = latest.current;
    if (!before) return;
    const next = edit(before);
    latest.current = next;
    pending.current = next;
    setPreshow(next);
    setStatus("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), SAVE_DELAY_MS);
  }, []);

  const makeClip = useCallback(
    (url: string, name: string | undefined, kind: PreshowKind): PreshowClip => {
      const clip: PreshowClip = {
        id: newId(),
        // Uploads are stored as "<time>-<name>"; people only want the name.
        label: name ?? labelFromUrl(url).replace(/^\d{10,}-/, "").replace(/[_-]+/g, " "),
        kind,
        url,
        durationSec: null,
      };
      void readDuration(url).then((durationSec) => {
        if (durationSec === null) return;
        const set = (c: PreshowClip) => (c.id === clip.id ? { ...c, durationSec } : c);
        change((p) => ({ ...p, clips: p.clips.map(set), opening: p.opening.map(set), filler: p.filler && set(p.filler) }));
      });
      return clip;
    },
    [change],
  );

  if (!preshow) return error ? <p className="rounded-lg border border-[var(--sh-gold)]/45 bg-[var(--sh-gold)]/10 p-3 text-xs">{error}</p> : null;

  const list = totalSeconds(preshow.clips);
  const opening = totalSeconds(preshow.opening);
  const now = new Date();
  const start = msUntil(preshow.startTime, now);
  const show = msUntil(preshow.showTime, now);
  const slot = start !== null && show !== null && show > start ? Math.round((show - start) / 1000) : null;

  return (
    <div className="space-y-2">
      <Section
        step={1}
        title="Pre-show"
        summary={hasPlaylist(preshow) ? `${preshow.clips.length} clips · ${formatLength(list.seconds)}` : "Ads, interviews, behind the scenes"}
      >
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="preshow-start" className="text-xs">Pre-show starts</Label>
            <input id="preshow-start" type="time" className={cn(field, "w-full")} value={preshow.startTime} onChange={(e) => change((p) => ({ ...p, startTime: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="preshow-show" className="text-xs">Show time</Label>
            <input id="preshow-show" type="time" className={cn(field, "w-full")} value={preshow.showTime} onChange={(e) => change((p) => ({ ...p, showTime: e.target.value }))} />
          </div>
        </div>
        {preshow.clips.length ? (
          <ClipList clips={preshow.clips} showKind onChange={(clips) => change((p) => ({ ...p, clips }))} />
        ) : (
          <p className="text-xs text-muted-foreground">Add clips in the order they should play.</p>
        )}
        <AddClip label="Add clip" library={library} onAdd={(url, name) => { const clip = makeClip(url, name, "behind_the_scenes"); change((p) => ({ ...p, clips: [...p.clips, clip] })); }} />
        {slot !== null && preshow.clips.length ? (
          <div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-[var(--sh-red)]" style={{ width: `${Math.min(100, (list.seconds / slot) * 100)}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatLength(list.seconds)} of {formatLength(slot)}.{" "}
              {list.seconds > slot
                ? `Runs ${formatLength(list.seconds - slot)} past show time.`
                : list.seconds < slot
                  ? preshow.filler
                    ? "The filler loop covers the rest."
                    : `Add a filler loop for the last ${formatLength(slot - list.seconds)}.`
                  : "A perfect fit."}
            </p>
          </div>
        ) : null}
        <div className="space-y-1.5 border-t border-border pt-3">
          <p className="text-xs font-semibold">Filler loop</p>
          <p className="text-xs text-muted-foreground">Repeats after the last clip until you engage the film.</p>
          {preshow.filler ? (
            <ClipRow
              clip={preshow.filler}
              index={0}
              count={1}
              showKind={false}
              onChange={(patch) => change((p) => ({ ...p, filler: p.filler && { ...p.filler, ...patch } }))}
              onRemove={() => change((p) => ({ ...p, filler: null }))}
            />
          ) : (
            <AddClip label="Add filler loop" library={library} onAdd={(url, name) => { const clip = makeClip(url, name, "promo"); change((p) => ({ ...p, filler: clip })); }} />
          )}
        </div>
        <div className="space-y-1 border-t border-border pt-3">
          <Label htmlFor="preshow-crowd" className="text-xs">Line after the guest count</Label>
          <Input id="preshow-crowd" className="h-8 text-sm" value={preshow.crowdLine} placeholder="ghosts have arrived" onChange={(e) => change((p) => ({ ...p, crowdLine: e.target.value }))} />
          <p className="text-xs text-muted-foreground">Shows as “143 {preshow.crowdLine.trim() || "…"}”. Leave empty to hide the count.</p>
        </div>
      </Section>

      <Section
        step={2}
        title="Opening"
        summary={preshow.opening.length ? `${preshow.opening.length} clips · ${formatLength(opening.seconds + (preshow.countdown ? 10 : 0))}` : "Feature Presentation, production logos"}
      >
        <p className="text-xs text-muted-foreground">Plays full screen when you engage, then goes straight into the first scene.</p>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--sh-red)]" checked={preshow.countdown} onChange={(e) => change((p) => ({ ...p, countdown: e.target.checked }))} />
          Start with the 10-second countdown
        </label>
        <ClipList clips={preshow.opening} showKind={false} onChange={(clips) => change((p) => ({ ...p, opening: clips }))} />
        <AddClip label="Add opening clip" library={library} onAdd={(url, name) => { const clip = makeClip(url, name, "promo"); change((p) => ({ ...p, opening: [...p.opening, clip] })); }} />
        {others.length ? (
          <select
            className={cn(field, "w-full")}
            aria-label="Copy from another show"
            value=""
            onChange={(e) => {
              const [part, id] = e.target.value.split(":");
              const from = parsePreshow(others.find((x) => x.id === id)?.preshow);
              const copy = (c: PreshowClip) => ({ ...c, id: newId() });
              if (part === "opening") change((p) => ({ ...p, countdown: from.countdown, opening: [...p.opening, ...from.opening.map(copy)] }));
              if (part === "clips") change((p) => ({ ...p, clips: [...p.clips, ...from.clips.map(copy)], filler: p.filler ?? (from.filler && copy(from.filler)) }));
            }}
          >
            <option value="">Copy from another show…</option>
            {others.flatMap((e) => {
              const p = parsePreshow(e.preshow);
              return [
                p.opening.length ? <option key={`o${e.id}`} value={`opening:${e.id}`}>{`Opening from ${e.title}`}</option> : null,
                hasPlaylist(p) ? <option key={`c${e.id}`} value={`clips:${e.id}`}>{`Pre-show from ${e.title}`}</option> : null,
              ];
            })}
          </select>
        ) : null}
      </Section>

      <p className={cn("px-1 text-xs", error ? "text-[var(--sh-red-hot)]" : "text-muted-foreground")} role="status">
        {error ?? (status === "saving" ? "Saving…" : status === "saved" ? "Saved. Rooms still in the lobby are updated too." : "Pre-show and opening save by themselves.")}
        {error ? (
          <button type="button" className="ml-2 underline" onClick={() => void flush()}>
            Try again
          </button>
        ) : null}
      </p>
    </div>
  );
}
