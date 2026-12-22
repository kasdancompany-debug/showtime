export const DEFAULT_VOTE_SECONDS = 30;
export const MIN_VOTE_SECONDS = 5;
export const MAX_VOTE_SECONDS = 600;
/** Choices offered in Show builder. */
export const VOTE_SECONDS_CHOICES = [15, 20, 30, 45, 60, 90, 120] as const;

/** Any stored or imported value → a duration the database accepts. */
export function normalizeVoteSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_VOTE_SECONDS;
  return Math.min(MAX_VOTE_SECONDS, Math.max(MIN_VOTE_SECONDS, Math.round(value)));
}

/** ISO deadline for a vote that opens (or is extended) at `nowMs`. */
export function voteDeadline(nowMs: number, seconds: number): string {
  return new Date(nowMs + seconds * 1000).toISOString();
}

/** Adds time to a running vote; a vote that has already hit zero restarts from now. */
export function extendDeadline(currentIso: string | null, nowMs: number, seconds: number): string {
  const current = currentIso ? Date.parse(currentIso) : Number.NaN;
  return voteDeadline(Number.isFinite(current) ? Math.max(current, nowMs) : nowMs, seconds);
}
