/**
 * Types mirroring the daemon's `GET /api/v1/state` payload
 * (Symphony spec §13.7.2, snake_case). Fields the spec example omits but
 * this deployment is expected to send — issue `title`, `workspace_path`,
 * `config_error`, the signed-in `user` — are optional, and a few alias
 * spellings (`url` vs `issue_url`, `workspace.path` vs `workspace_path`)
 * are tolerated via the normalizer helpers below so the UI never breaks
 * on minor server-shape drift.
 */

export interface TokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
}

export interface RunningEntry {
  issue_id?: string | null;
  /** Canonical identifier after normalization (server sends `identifier`). */
  issue_identifier: string;
  /** Server spelling, tolerated on input before normalization. */
  identifier?: string | null;
  issue_url?: string | null;
  /** Alias tolerated for servers that send `url` instead of `issue_url`. */
  url?: string | null;
  title?: string | null;
  state?: string | null;
  session_id?: string | null;
  thread_id?: string | null;
  turn_id?: string | null;
  turn_count?: number;
  last_event?: string | null;
  last_message?: string | null;
  started_at?: string | null;
  last_event_at?: string | null;
  /** Server spelling, tolerated on input before normalization. */
  last_codex_event_at?: string | null;
  tokens?: TokenUsage | null;
  workspace_path?: string | null;
  workspace?: { path?: string | null } | string | null;
}

export interface RetryingEntry {
  issue_id?: string | null;
  /** Canonical identifier after normalization (server sends `identifier`). */
  issue_identifier: string;
  /** Server spelling, tolerated on input before normalization. */
  identifier?: string | null;
  issue_url?: string | null;
  /** Alias tolerated for servers that send `url` instead of `issue_url`. */
  url?: string | null;
  attempt?: number | null;
  /** Absolute ISO due time (spec §13.7 shape). */
  due_at?: string | null;
  /** Relative spellings, if the server sends them instead of `due_at`. */
  due_in_seconds?: number | null;
  due_in_ms?: number | null;
  retry_in_seconds?: number | null;
  error?: string | null;
}

export interface StateCounts {
  running?: number;
  retrying?: number;
}

export interface CodexTotals {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  /** Aggregate runtime seconds, including active sessions. */
  seconds_running?: number;
}

export interface OperatorUser {
  login?: string | null;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

export type ConfigError =
  | string
  | { code?: string; message?: string; error?: string }
  | null
  | undefined;

export interface SymphonyState {
  generated_at?: string;
  /** Last orchestrator tick, when the server reports it. */
  last_tick_at?: string | null;
  counts?: StateCounts;
  running: RunningEntry[];
  retrying: RetryingEntry[];
  codex_totals?: CodexTotals | null;
  /** Latest rate-limit payload; shape is implementation-defined. */
  rate_limits?: unknown;
  config_error?: ConfigError;
  /** Present when the server includes the signed-in operator. */
  user?: OperatorUser | null;
  viewer?: OperatorUser | null;
  current_user?: OperatorUser | null;
  operator?: OperatorUser | null;
}

export interface RefreshResponse {
  queued?: boolean;
  coalesced?: boolean;
  requested_at?: string;
  operations?: string[];
}

/* ------------------------------------------------------------------ */
/* Normalizers — read the tolerated alias spellings in one place.      */
/* ------------------------------------------------------------------ */

type UrlCarrier = { issue_url?: string | null; url?: string | null };

export function issueUrl(entry: UrlCarrier): string | null {
  return entry.issue_url ?? entry.url ?? null;
}

export function workspacePath(entry: RunningEntry): string | null {
  if (entry.workspace_path) return entry.workspace_path;
  if (entry.workspace && typeof entry.workspace === "object") {
    return entry.workspace.path ?? null;
  }
  if (typeof entry.workspace === "string") return entry.workspace;
  return null;
}

/** Seconds until a retry is due, from whichever field the server sends. */
export function retryDueInSeconds(
  entry: RetryingEntry,
  now: Date = new Date(),
): number | null {
  if (typeof entry.due_in_seconds === "number") return entry.due_in_seconds;
  if (typeof entry.retry_in_seconds === "number") return entry.retry_in_seconds;
  if (typeof entry.due_in_ms === "number") return entry.due_in_ms / 1000;
  if (entry.due_at) {
    const due = new Date(entry.due_at).getTime();
    if (!Number.isNaN(due)) return Math.ceil((due - now.getTime()) / 1000);
  }
  return null;
}

export function operatorUser(state: SymphonyState): OperatorUser | null {
  return (
    state.user ?? state.viewer ?? state.current_user ?? state.operator ?? null
  );
}
