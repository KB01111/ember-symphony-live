import type {
  OperatorUser,
  RetryingEntry,
  RunningEntry,
  SymphonyState,
} from "./types";

/**
 * The single place server field spellings are translated to the canonical
 * internal shape the components consume.
 *
 * The daemon's `GET /api/v1/state` payload (apps/server `toStateResponse`)
 * sends `identifier`, `url`, and `last_codex_event_at`; the web types were
 * written against `issue_identifier`, `issue_url`, and `last_event_at`.
 * Normalizing once at the client boundary means no component needs to know
 * about server spellings. Input aliases from every known spelling are
 * accepted so minor server-shape drift degrades gracefully instead of
 * blanking the UI.
 */

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as RawRecord)
    : {};
}

function firstString(record: RawRecord, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function stringOrNull(record: RawRecord, ...keys: string[]): string | null {
  const value = firstString(record, ...keys);
  return value;
}

function numberOrUndefined(record: RawRecord, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function normalizeRunning(raw: unknown): RunningEntry {
  const entry = asRecord(raw);
  const workspace = entry.workspace;
  return {
    issue_id: stringOrNull(entry, "issue_id", "issueId"),
    issue_identifier:
      stringOrNull(entry, "identifier", "issue_identifier", "issueIdentifier") ?? "",
    issue_url: stringOrNull(entry, "url", "issue_url", "issueUrl"),
    title: stringOrNull(entry, "title"),
    state: stringOrNull(entry, "state"),
    session_id: stringOrNull(entry, "session_id", "sessionId"),
    thread_id: stringOrNull(entry, "thread_id", "threadId"),
    turn_id: stringOrNull(entry, "turn_id", "turnId"),
    turn_count: numberOrUndefined(entry, "turn_count", "turnCount"),
    last_event: stringOrNull(entry, "last_event", "lastEvent"),
    last_message: stringOrNull(entry, "last_message", "lastMessage"),
    started_at: stringOrNull(entry, "started_at", "startedAt"),
    last_event_at: stringOrNull(
      entry,
      "last_codex_event_at",
      "lastCodexEventAt",
      "last_event_at",
      "lastEventAt",
    ),
    workspace_path:
      stringOrNull(entry, "workspace_path", "workspacePath") ??
      (typeof workspace === "string"
        ? workspace
        : workspace !== null && typeof workspace === "object"
          ? stringOrNull(asRecord(workspace), "path")
          : null),
    tokens:
      entry.tokens !== null && typeof entry.tokens === "object"
        ? (entry.tokens as RunningEntry["tokens"])
        : null,
  };
}

function normalizeRetrying(raw: unknown, generatedAt: string | null): RetryingEntry {
  const entry = asRecord(raw);
  const dueInMs = numberOrUndefined(entry, "due_in_ms", "dueInMs");
  // Derive an absolute due time from the snapshot generation time so the
  // retrying table can render "due at <absolute>" from the same snapshot.
  let dueAt = stringOrNull(entry, "due_at", "dueAt");
  if (!dueAt && dueInMs != null && generatedAt) {
    const generated = new Date(generatedAt).getTime();
    if (!Number.isNaN(generated)) {
      dueAt = new Date(generated + dueInMs).toISOString();
    }
  }
  return {
    issue_id: stringOrNull(entry, "issue_id", "issueId"),
    issue_identifier:
      stringOrNull(entry, "identifier", "issue_identifier", "issueIdentifier") ?? "",
    issue_url: stringOrNull(entry, "url", "issue_url", "issueUrl"),
    attempt: numberOrUndefined(entry, "attempt"),
    due_at: dueAt,
    due_in_ms: dueInMs,
    due_in_seconds:
      numberOrUndefined(entry, "due_in_seconds") ??
      (dueInMs != null ? dueInMs / 1000 : undefined),
    error: stringOrNull(entry, "error", "lastError", "last_error"),
  };
}

/** Normalize a raw `GET /api/v1/state` payload into the canonical shape. */
export function normalizeState(body: unknown): SymphonyState {
  const raw = asRecord(body);
  const runningRaw = Array.isArray(raw.running) ? raw.running : [];
  const retryingRaw = Array.isArray(raw.retrying) ? raw.retrying : [];
  const generatedAt = stringOrNull(raw, "generated_at", "generatedAt");

  const running = runningRaw.map(normalizeRunning);
  const retrying = retryingRaw.map((entry) => normalizeRetrying(entry, generatedAt));

  const totals = asRecord(raw.codex_totals ?? raw.codexTotals ?? raw.totals);
  const userRaw = raw.user ?? raw.viewer ?? raw.current_user ?? raw.operator;
  const user: OperatorUser | null =
    userRaw !== null && typeof userRaw === "object" && !Array.isArray(userRaw)
      ? (() => {
          const u = userRaw as RawRecord;
          return {
            login: stringOrNull(u, "login"),
            name: stringOrNull(u, "name"),
            email: stringOrNull(u, "email"),
            avatar_url: stringOrNull(u, "avatar_url", "avatarUrl"),
          };
        })()
      : null;

  const countsRaw = asRecord(raw.counts);
  return {
    generated_at: generatedAt ?? undefined,
    last_tick_at: stringOrNull(raw, "last_tick_at", "lastTickAt"),
    counts: {
      running: numberOrUndefined(countsRaw, "running") ?? running.length,
      retrying: numberOrUndefined(countsRaw, "retrying") ?? retrying.length,
    },
    running,
    retrying,
    codex_totals: {
      input_tokens: numberOrUndefined(totals, "input_tokens", "inputTokens"),
      output_tokens: numberOrUndefined(totals, "output_tokens", "outputTokens"),
      total_tokens: numberOrUndefined(totals, "total_tokens", "totalTokens"),
      seconds_running: numberOrUndefined(totals, "seconds_running", "secondsRunning"),
    },
    rate_limits: raw.rate_limits ?? raw.rateLimits ?? null,
    config_error:
      (raw.config_error as SymphonyState["config_error"]) ??
      (raw.configError as SymphonyState["config_error"]) ??
      null,
    user,
  };
}
