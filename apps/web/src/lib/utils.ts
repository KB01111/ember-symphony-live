/**
 * Class-name joining (clsx-like, no dependency) and pure formatting helpers
 * for the operator console. Everything here is deterministic and unit-tested
 * in `utils.test.ts` — helpers accept an explicit `now` where time matters.
 */

export type ClassValue =
  | string
  | number
  | false
  | null
  | undefined
  | ClassValue[];

/** Join class names, dropping falsy values (a minimal `cn`/`clsx`). */
export function cn(...inputs: ClassValue[]): string {
  const parts: string[] = [];
  const visit = (value: ClassValue): void => {
    if (!value) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    parts.push(String(value));
  };
  for (const input of inputs) visit(input);
  return parts.join(" ");
}

const EM_DASH = "—";

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Parse an ISO timestamp, returning `null` for missing/invalid values. */
export function parseTimestamp(
  value: string | null | undefined,
): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Human relative time for past timestamps: "just now", "12s ago", "4m ago",
 * "2h ago", "3d ago". Future timestamps (clock skew) read as "just now".
 */
export function formatRelativeTime(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  const date = parseTimestamp(value ?? null);
  if (!date) return EM_DASH;
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Compact token/number formatting: 999 -> "999", 1200 -> "1.2k",
 * 12_400 -> "12k", 2_500_000 -> "2.5M". Invalid input -> "—".
 */
export function formatTokenCount(value: number | null | undefined): string {
  const n = finiteOrNull(value);
  if (n === null) return EM_DASH;
  const abs = Math.abs(n);
  const trim = (text: string): string =>
    text.endsWith(".0") ? text.slice(0, -2) : text;
  if (abs < 1_000) return String(Math.round(n));
  if (abs < 1_000_000) {
    return `${trim((n / 1_000).toFixed(abs >= 10_000 ? 0 : 1))}k`;
  }
  if (abs < 1_000_000_000) {
    return `${trim((n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1))}M`;
  }
  return `${trim((n / 1_000_000_000).toFixed(1))}B`;
}

/** Exact locale number for tooltips/subtitles: 7400 -> "7,400". */
export function formatNumber(value: number | null | undefined): string {
  const n = finiteOrNull(value);
  if (n === null) return EM_DASH;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
}

/**
 * Aggregate runtime seconds -> "45s", "1m 05s", "2h 04m", "1d 2h".
 * Fractional seconds are floored. Invalid input -> "—".
 */
export function formatDurationSeconds(
  seconds: number | null | undefined,
): string {
  const n = finiteOrNull(seconds);
  if (n === null || n < 0) return EM_DASH;
  const total = Math.floor(n);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

/** Seconds until a retry is due -> "45s", "2m 03s", "1h 12m", "due now". */
export function formatDueInSeconds(
  seconds: number | null | undefined,
): string {
  const n = finiteOrNull(seconds);
  if (n === null) return EM_DASH;
  if (n <= 0) return "due now";
  const total = Math.floor(n);
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

/** Due-in label derived from an absolute retry `due_at` timestamp. */
export function formatDueAt(
  dueAt: string | null | undefined,
  now: Date = new Date(),
): string {
  const date = parseTimestamp(dueAt ?? null);
  if (!date) return EM_DASH;
  return formatDueInSeconds(Math.ceil((date.getTime() - now.getTime()) / 1000));
}

/** Absolute timestamp for `title` tooltips, e.g. "24 Feb 2026, 20:14:59". */
export function formatAbsoluteTime(
  value: string | null | undefined,
): string {
  const date = parseTimestamp(value ?? null);
  if (!date) return EM_DASH;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * One-line, JSON-ish summary of the latest rate-limit payload.
 * Primitives render as `key: value`; nested windows (Codex `primary` /
 * `secondary`) surface their `used_percent` when present. Anything deeper
 * or unrecognised collapses to the top-level key names so the stat card
 * stays scannable. Returns `null` when there is nothing to show.
 */
export function summarizeRateLimits(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  const render = (input: unknown): string | null => {
    if (typeof input === "number" || typeof input === "boolean") {
      return String(input);
    }
    if (typeof input === "string") return input.length > 0 ? input : null;
    if (Array.isArray(input)) {
      const parts = input
        .map(render)
        .filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(", ") : null;
    }
    if (typeof input === "object") {
      const record = input as Record<string, unknown>;
      const usedPercent = finiteOrNull(record.used_percent);
      if (usedPercent !== null) return `${formatNumber(usedPercent)}% used`;
      const parts: string[] = [];
      for (const [key, entry] of Object.entries(record)) {
        const rendered = render(entry);
        if (rendered !== null) parts.push(`${key}: ${rendered}`);
        if (parts.length >= 4) break;
      }
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    return null;
  };

  const summary = render(value);
  if (!summary) return null;
  return summary.length > 96 ? `${summary.slice(0, 95)}…` : summary;
}

/** Extract a display message from a `config_error` string or object. */
export function configErrorMessage(
  value: string | { message?: string; error?: string; code?: string } | null | undefined,
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value.trim() || null;
  const message = value.message ?? value.error ?? value.code;
  return message && message.trim() ? message : "Unknown configuration error";
}

/** Truncate with an ellipsis, keeping `max` visible characters. */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}
