"use client";

import { useCallback, useRef, useState } from "react";
import { FolderOpen, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { isWebReadyMp4 } from "@/lib/showtime/web-ready-video";
import { safeStem, transcodeVideoToMp4, type TranscodeProgress } from "@/lib/showtime/video-transcode-client";
import { uploadReelVideo } from "@/lib/showtime/upload-reel-client";
import { cn } from "@/lib/utils";

type ReelTranscodeUploadZoneProps = {
  disabled: boolean;
  onUploaded: (publicUrl: string) => void;
};

type Phase = "idle" | "loading" | "encoding" | "uploading";

function phaseLabel(phase: Phase, ratio: number): string {
  if (phase === "loading") return "Getting ready…";
  if (phase === "encoding") return `Transcoding… ${Math.round(ratio * 100)}%`;
  if (phase === "uploading") return `Uploading… ${Math.round(ratio * 100)}%`;
  return "";
}

/**
 * Drop any video file. A web-ready MP4 goes up untouched; anything else is converted to H.264 in
 * the browser first. Uploads run in pieces to Supabase Storage and survive a dropped connection.
 */
export function ReelTranscodeUploadZone({ disabled, onUploaded }: ReelTranscodeUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [ratio, setRatio] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const busy = phase !== "idle";

  const uploadFile = useCallback(
    async (file: File) => {
      setError(null);
      setPhase("loading");
      setRatio(0);
      try {
        const { blob, filename } = (await isWebReadyMp4(file))
          ? { blob: new Blob([file], { type: "video/mp4" }), filename: `${safeStem(file.name.replace(/\.[^.]+$/, ""))}.mp4` }
          : await transcodeVideoToMp4(file, (p: TranscodeProgress) => {
              setPhase(p.stage);
              setRatio(p.ratio);
            });
        setPhase("uploading");
        setRatio(0);
        const publicUrl = await uploadReelVideo(blob, filename, setRatio);
        onUploaded(publicUrl);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload failed.");
      } finally {
        setPhase("idle");
        setDragOver(false);
      }
    },
    [onUploaded],
  );

  const onPick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (f) void uploadFile(f);
    },
    [uploadFile],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      if (disabled || busy) return;
      const f = e.dataTransfer.files?.[0];
      if (f) void uploadFile(f);
    },
    [disabled, busy, uploadFile],
  );

  const inactive = disabled || busy;

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mov"
        className="sr-only"
        tabIndex={-1}
        onChange={onPick}
        disabled={inactive}
      />
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          if (!inactive) setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!inactive) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn(
          "rounded-lg border-2 border-dashed px-3 py-4 text-center transition-colors",
          inactive ? "opacity-50" : "",
          dragOver && !inactive ? "border-primary bg-primary/10" : "border-border bg-muted/20",
        )}
      >
        {busy ? (
          <div className="space-y-2">
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {phaseLabel(phase, ratio)}
            </p>
            {phase === "encoding" || phase === "uploading" ? (
              <div className="mx-auto h-1 w-full max-w-[16rem] overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(ratio * 100)}%` }} />
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <Upload className="mx-auto mb-2 size-8 text-muted-foreground opacity-70" aria-hidden />
            <p className="text-sm font-medium text-foreground">Drag & drop a video file here</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Best: an H.264 MP4 at 1080p, about 10 Mbps. It uploads exactly as is, at any length. Other files up to 500 MB
              are converted here first.
            </p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={inactive}
              onClick={() => inputRef.current?.click()}
              className="mt-3"
            >
              <FolderOpen className="mr-1.5 size-3.5" />
              Choose video file
            </Button>
          </>
        )}
      </div>
      {error ? <p className="text-destructive text-xs">{error}</p> : null}
    </div>
  );
}
